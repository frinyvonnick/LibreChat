/**
 * Fork (snotra) base-tool-names: what the box receives from an agent built by the real `createRun`,
 * a tool found by `tool_search` in an earlier turn. Only `Run.create` is stubbed, to read the
 * client options `createRun` hands the graph; the request leaves through their `fetch`.
 */
import { Run } from '@librechat/agents';
import type { AppConfig } from '@librechat/data-schemas';
import { createRun } from '~/agents/run';

jest.mock('winston', () => ({
  createLogger: jest.fn(() => ({
    write: jest.fn(),
    debug: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    info: jest.fn(),
  })),
  format: Object.assign(
    jest.fn((fn) => () => ({ transform: fn })),
    {
      combine: jest.fn(),
      colorize: jest.fn(),
      simple: jest.fn(),
      label: jest.fn(),
      timestamp: jest.fn(),
      printf: jest.fn(),
      errors: jest.fn(),
      splat: jest.fn(),
      json: jest.fn(),
    },
  ),
  addColors: jest.fn(),
  transports: { Console: jest.fn(), DailyRotateFile: jest.fn(), File: jest.fn() },
}));

jest.mock('@librechat/agents', () => ({
  ...jest.requireActual('@librechat/agents'),
  Run: {
    create: jest.fn().mockResolvedValue({ processStream: jest.fn().mockResolvedValue(undefined) }),
  },
}));

jest.mock('~/agents/checkpointer', () => ({
  getAgentCheckpointer: jest.fn().mockResolvedValue({}),
}));

type ToolDefinition = { name: string; description: string; defer_loading?: boolean };

function toolDefinitions(): ToolDefinition[] {
  return [
    { name: 'bash_tool', description: 'Runs a command.' },
    { name: 'tool_search', description: 'Finds a deferred tool.' },
    { name: 'fetch_page_mcp_web', description: 'Reads a page.', defer_loading: true },
    {
      name: 'create_canvas_mcp_canvas-drop',
      description: 'Publishes a page.',
      defer_loading: true,
    },
  ];
}

function recordingFetch() {
  const bodies: Record<string, unknown>[] = [];
  const fetch = async (_input: unknown, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)));
    return new Response('{}', { status: 200 });
  };
  return { bodies, fetch };
}

async function sentBody(endpoint: string): Promise<Record<string, unknown>> {
  const recorder = recordingFetch();
  const definitions = toolDefinitions();
  (Run.create as jest.Mock).mockClear();
  await createRun({
    agents: [
      {
        id: 'agent_1',
        provider: 'openAI',
        endpoint,
        model: 'Qwen4-35B-A3B',
        tools: [],
        hasDeferredTools: true,
        toolDefinitions: definitions,
        toolRegistry: new Map(definitions.map((definition) => [definition.name, definition])),
        model_parameters: {
          model: 'Qwen4-35B-A3B',
          configuration: { baseURL: 'http://llama-server.invalid/v1', fetch: recorder.fetch },
        },
        maxContextTokens: 100_000,
        toolContextMap: {},
        instructions: 'You are Snotra.',
      },
    ] as never,
    discoveredToolNames: ['fetch_page_mcp_web'],
    signal: new AbortController().signal,
    streaming: true,
    streamUsage: true,
    appConfig: {} as AppConfig,
  });
  const agentInputs = (Run.create as jest.Mock).mock.calls[0][0].graphConfig.agents[0];
  const fetch = agentInputs.clientOptions.configuration.fetch as (
    input: string,
    init: RequestInit,
  ) => Promise<Response>;
  /** The tools the model is bound to this turn: its own, and the one discovered before. */
  const body = JSON.stringify({
    model: 'Qwen4-35B-A3B',
    messages: [{ role: 'user', content: 'Lis la page suivante.' }],
    tools: ['fetch_page_mcp_web', 'tool_search', 'bash_tool'].map((name) => ({
      type: 'function',
      function: { name, parameters: { type: 'object' } },
    })),
  });
  await fetch('http://llama-server.invalid/v1/chat/completions', { method: 'POST', body });
  return recorder.bodies[0];
}

describe('createRun names the agent’s own tools to the box (snotra base-tool-names)', () => {
  it('sends the agent’s own tools to the box, without the one discovered in an earlier turn', async () => {
    const body = await sentBody('Qwen4-35B-A3B');

    expect(body.chat_template_kwargs).toEqual({ base_tool_names: ['bash_tool', 'tool_search'] });
  });

  it('sends no template options to another endpoint', async () => {
    const body = await sentBody('OpenRouter');

    expect(body).not.toHaveProperty('chat_template_kwargs');
  });
});
