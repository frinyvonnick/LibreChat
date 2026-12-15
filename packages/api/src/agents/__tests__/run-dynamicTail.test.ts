import { HumanMessage } from '@langchain/core/messages';
import { moveDynamicInstructionsToMessages } from '~/agents/tail';
import { createRun } from '~/agents/run';

jest.mock('winston', () => ({
  createLogger: jest.fn(() => ({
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

import { Run } from '@librechat/agents';

const MEMORY_TAIL = '# Existing memory about the user:\n1. [2026-12-14]. Lives in Nantes.';

describe('createRun with a dynamic tail moved into the messages', () => {
  it('gives the moved tail back to the self subagent, which does not inherit the messages', async () => {
    const agent = {
      id: 'agent_1',
      provider: 'openAI',
      endpoint: 'Qwen4-35B-A3B',
      model: 'Qwen4-35B-A3B',
      tools: [],
      model_parameters: { model: 'Qwen4-35B-A3B' },
      maxContextTokens: 100_000,
      toolContextMap: {},
      instructions: 'Base agent instructions',
      additional_instructions: MEMORY_TAIL,
      subagents: { enabled: true },
    };
    const { messages } = moveDynamicInstructionsToMessages({
      agent,
      messages: [new HumanMessage('latest question')],
      tokenCounter: () => 1,
    });

    await createRun({
      agents: [agent] as never,
      messages,
      signal: new AbortController().signal,
      streaming: true,
      streamUsage: true,
    });

    const [root] = (Run.create as jest.Mock).mock.calls[0][0].graphConfig.agents as Array<
      Record<string, unknown>
    >;
    expect(root.additional_instructions).toBeUndefined();
    const self = (root.subagentConfigs as Array<Record<string, unknown>>).find(
      (config) => config.self === true,
    );
    expect(self).toBeDefined();
    expect(
      (self?.agentInputs as Record<string, unknown> | undefined)?.additional_instructions,
    ).toBe(MEMORY_TAIL);
  });
});
