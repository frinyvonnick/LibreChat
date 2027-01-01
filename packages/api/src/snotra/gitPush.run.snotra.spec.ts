/**
 * Fork (snotra) sre-git-push: the `bash_tool` the real `createRun` hands the graph, for the agent
 * named in `snotra.gitPush.agentIds` and for another. Only `Run.create` is stubbed, to read the
 * agent inputs `createRun` builds.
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

type ToolDefinition = { name: string; description: string; parameters?: Record<string, unknown> };

async function bashToolHandedToGraph(agentId: string): Promise<ToolDefinition | undefined> {
  const definitions: ToolDefinition[] = [
    {
      name: 'bash_tool',
      description: 'Runs a command.',
      parameters: { type: 'object', properties: { command: { type: 'string' } } },
    },
  ];
  (Run.create as jest.Mock).mockClear();
  await createRun({
    agents: [
      {
        id: agentId,
        provider: 'openAI',
        endpoint: 'Qwen4-35B-A3B',
        model: 'Qwen4-35B-A3B',
        tools: [],
        toolDefinitions: definitions,
        toolRegistry: new Map(definitions.map((definition) => [definition.name, definition])),
        model_parameters: {
          model: 'Qwen4-35B-A3B',
          configuration: { baseURL: 'http://llama-server.invalid/v1' },
        },
        maxContextTokens: 100_000,
        toolContextMap: {},
        instructions: 'You are the SRE agent.',
      },
    ] as never,
    signal: new AbortController().signal,
    streaming: true,
    streamUsage: true,
    appConfig: {
      config: { snotra: { gitPush: { agentIds: ['agent_sre'] } } },
    } as unknown as AppConfig,
  });
  const agentInputs = (Run.create as jest.Mock).mock.calls[0][0].graphConfig.agents[0];
  return (agentInputs.toolDefinitions as ToolDefinition[]).find(({ name }) => name === 'bash_tool');
}

describe('createRun declares git_push on the bash_tool of the listed agent only (snotra sre-git-push)', () => {
  it('hands the graph a bash_tool with git_push for the agent of snotra.gitPush.agentIds', async () => {
    const bashTool = await bashToolHandedToGraph('agent_sre');
    const properties = bashTool?.parameters?.properties as Record<string, { required?: string[] }>;
    expect(properties.command).toEqual({ type: 'string' });
    expect(properties.git_push?.required).toEqual(['repository', 'branch', 'commit', 'directory']);
  });

  it('hands the graph the bash_tool unchanged for another agent', async () => {
    const bashTool = await bashToolHandedToGraph('agent_other');
    expect(bashTool?.parameters?.properties).not.toHaveProperty('git_push');
  });
});
