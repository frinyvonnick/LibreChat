/**
 * Fork (snotra): what `createRun` does with an agent whose turn context left the system message
 * (`snotra/promptCache.ts`).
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

const STABLE = { endpoints: { agents: { promptCache: { stableContext: true } } } } as AppConfig;

function agent(extra: Record<string, unknown> = {}) {
  return {
    id: 'agent_1',
    provider: 'openAI',
    endpoint: 'Qwen4-35B-A3B',
    model: 'Qwen4-35B-A3B',
    tools: [],
    model_parameters: { model: 'Qwen4-35B-A3B' },
    maxContextTokens: 100_000,
    toolContextMap: {},
    instructions: 'Base agent instructions',
    additional_instructions: 'Fixed guard.',
    ...extra,
  };
}

async function rootInputs(
  runAgent: Record<string, unknown>,
  extra: Record<string, unknown> = {},
): Promise<Record<string, unknown>> {
  (Run.create as jest.Mock).mockClear();
  await createRun({
    agents: [runAgent] as never,
    signal: new AbortController().signal,
    streaming: true,
    streamUsage: true,
    appConfig: STABLE,
    ...extra,
  });
  return (Run.create as jest.Mock).mock.calls[0][0].graphConfig.agents[0];
}

describe('createRun with the turn context placed in the messages', () => {
  it('gives the context back to the self subagent, which does not inherit the messages', async () => {
    const root = await rootInputs(
      agent({ placedTurnContext: 'Memories: Nantes', subagents: { enabled: true } }),
    );

    expect(root.additional_instructions).toBe('Fixed guard.');
    const self = (root.subagentConfigs as Array<Record<string, unknown>>).find(
      (config) => config.self === true,
    );
    expect(
      (self?.agentInputs as Record<string, unknown> | undefined)?.additional_instructions,
    ).toBe('Fixed guard.\n\nMemories: Nantes');
  });

  it('leaves the run date out of the system message, the placed context carries it', async () => {
    const promptClock = {
      conversationCreatedAt: '2026-12-14T08:00:00.000Z',
      turnStartedAt: Date.UTC(2026, 11, 15, 8, 0),
      body: { timezone: 'Europe/Paris' },
    };
    const dated = { dynamicToolContextMap: { web_search: 'Conversation date: 2026-12-14' } };

    const placed = await rootInputs(agent({ ...dated, placedTurnContext: 'Memories' }), {
      promptClock,
    });
    const upstream = await rootInputs(agent(dated), { promptClock });

    expect(placed.additional_instructions).toBe('Fixed guard.');
    expect(upstream.additional_instructions).toContain('Current date for this run');
  });

  it('keeps a summary at the same place across runs on a custom endpoint', async () => {
    const root = await rootInputs(agent(), {
      initialSummary: { text: 'Previous conversation summary', tokenCount: 500 },
    });

    /** Set, even empty, the SDK sends any summary as a message right after the system message,
     *  in the run that creates it and in the next one alike. */
    expect(root.conversation_instructions).toBe('');
  });

  it('leaves the conversation instructions to upstream on the native OpenAI endpoint', async () => {
    const root = await rootInputs(agent({ endpoint: 'openAI' }));

    expect(root.conversation_instructions).toBeUndefined();
  });
});
