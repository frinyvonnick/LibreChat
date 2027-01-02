/**
 * Fork (snotra) stable-deferred-listing: `finalizeAgentInput` appends the deferred tools the model may
 * search to the `tool_search` description. `createRun` also binds, from the next turn on, the tools a
 * `tool_search` result already found, which takes them out of that listing, so the description changed
 * after every discovery and the box read the whole prompt again (60 000 to 85 000 tokens measured per
 * turn). The listing has to describe the agent's tools as they were configured, so it stays the same
 * from one turn to the next. Only `Run.create` is stubbed, to read the inputs `createRun` hands the
 * graph; the request leaves through their `fetch`.
 */
import { Constants, Providers, Run } from '@librechat/agents';
import type { AppConfig } from '@librechat/data-schemas';
import type { AllowedCaller, LCTool, LCToolRegistry } from '@librechat/agents';
import { ToolMessage } from '@librechat/agents/langchain/messages';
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

const BASE = 'Qwen4-35B-A3B';
const OTHER_SERVER = 'memos';
const SERVER = 'coolify';
const DISCOVERED = `manage_service${Constants.MCP_DELIMITER}${SERVER}`;
const REMAINING = `get_logs${Constants.MCP_DELIMITER}${SERVER}`;
const OTHER = `read_note${Constants.MCP_DELIMITER}${OTHER_SERVER}`;

function tool(name: string, description: string, deferLoading?: boolean): LCTool {
  return {
    name,
    description,
    parameters: { type: 'object', properties: { uuid: { type: 'string' } } },
    ...(deferLoading === true ? { defer_loading: true } : {}),
  };
}

/**
 * The agent's own registry, as `buildToolClassification` leaves it: three deferred tools, and the
 * tools of another server it never touches. The definition and its registry entry are one object,
 * the way `overrideDeferLoadingForDiscoveredTools` needs them.
 */
function registry(): LCToolRegistry {
  const own = [
    tool('bash_tool', 'Runs a command.'),
    {
      name: Constants.TOOL_SEARCH,
      description: 'Finds a deferred tool.',
      allowed_callers: ['direct'] satisfies AllowedCaller[],
    },
    tool(DISCOVERED, 'Start, stop or restart a Coolify service', true),
    tool(REMAINING, 'Read the logs of a Coolify application', true),
    tool(OTHER, 'Read a note', true),
  ];
  return new Map(own.map((definition) => [definition.name, definition]));
}

/** A successful `tool_search` result, as the model received it on the previous turn. */
function discovery(): ToolMessage {
  return new ToolMessage({
    content: JSON.stringify({ found: 1, tools: [{ name: DISCOVERED, status: 'loaded' }] }),
    tool_call_id: 'call_search',
    name: Constants.TOOL_SEARCH,
  });
}

/** The `tool_search` description the box's model is bound to this turn. */
async function searchDescription(messages: ToolMessage[]): Promise<string | undefined> {
  const tools = registry();
  (Run.create as jest.Mock).mockClear();
  await createRun({
    agents: [
      {
        id: 'agent_1',
        provider: Providers.OPENAI,
        endpoint: BASE,
        model: BASE,
        tools: [],
        hasDeferredTools: true,
        toolDefinitions: [...tools.values()],
        toolRegistry: tools,
        model_parameters: {
          model: BASE,
          configuration: { baseURL: 'http://llama-server.invalid/v1', fetch: globalThis.fetch },
        },
        maxContextTokens: 100_000,
        toolContextMap: {},
        instructions: 'You are Snotra.',
      },
    ] as never,
    messages,
    signal: new AbortController().signal,
    streaming: true,
    streamUsage: true,
    appConfig: {} as AppConfig,
  });
  const [agentInput] = (Run.create as jest.Mock).mock.calls[0][0].graphConfig.agents;
  return (agentInput.toolDefinitions as LCTool[]).find(
    (definition) => definition.name === Constants.TOOL_SEARCH,
  )?.description;
}

describe('createRun keeps the tool_search description from one turn to the next (snotra)', () => {
  it('names the same deferred tools once a tool_search result found one', async () => {
    const turnOne = await searchDescription([]);
    const turnTwo = await searchDescription([discovery()]);

    expect(turnTwo).toBe(turnOne);
  });

  it('keeps the discovered tool in the listing, still to be searched by name', async () => {
    const description = await searchDescription([discovery()]);

    expect(description).toContain(`${SERVER}: manage_service(…), get_logs(…)`);
    expect(description).toContain(`${OTHER_SERVER}: read_note(…)`);
  });

  it('leaves the agent’s own registry as it was configured', async () => {
    const tools = registry();
    (Run.create as jest.Mock).mockClear();
    await createRun({
      agents: [
        {
          id: 'agent_1',
          provider: Providers.OPENAI,
          endpoint: BASE,
          model: BASE,
          tools: [],
          hasDeferredTools: true,
          toolDefinitions: [...tools.values()],
          toolRegistry: tools,
          model_parameters: { model: BASE, apiKey: 'test' },
          maxContextTokens: 100_000,
          toolContextMap: {},
          instructions: 'You are Snotra.',
        },
      ] as never,
      messages: [discovery()],
      signal: new AbortController().signal,
      streaming: true,
      streamUsage: true,
      appConfig: {} as AppConfig,
    });
    const [agentInput] = (Run.create as jest.Mock).mock.calls[0][0].graphConfig.agents;

    expect(tools.get(DISCOVERED)?.defer_loading).toBe(false);
    /** The listing read a copy, so the definition the model is bound to stays bound. */
    const bound = (agentInput.toolDefinitions as LCTool[]).find(
      (definition) => definition.name === DISCOVERED,
    );
    expect(bound?.defer_loading).toBe(false);
  });
});
