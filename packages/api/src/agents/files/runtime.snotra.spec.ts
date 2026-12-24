jest.mock('@librechat/agents', () => ({
  ...jest.requireActual('@librechat/agents'),
  SUBAGENT_CONTEXT_VERSION: 1,
  Run: { create: jest.fn().mockResolvedValue({}) },
}));

import { z } from 'zod';
import { Run, buildChildInputs, normalizeSubagentConfigEntries } from '@librechat/agents';
import { tool } from '@librechat/agents/langchain/tools';
import type { SubagentExecutionContext } from '@librechat/agents';
import type { StructuredToolInterface } from '@librechat/agents/langchain/tools';
import type { RunFileSession } from './session';
import { createRun } from '../run';

type RunAgent = Parameters<typeof createRun>[0]['agents'][number];

interface BuiltAgentInput {
  agentId: string;
  graphTools?: StructuredToolInterface[];
  subagentConfigs?: Array<{ type: string }>;
}

/**
 * Feature sister-copy-file: the SDK drops every graph tool of a `self` entry, so a copy of an
 * agent that shares its files could neither list, publish nor read the run's files.
 */
describe('run file tools of a self copy', () => {
  beforeEach(() => jest.clearAllMocks());

  function makeSession() {
    return {
      activate: jest.fn(() => true),
      isActive: () => true,
      prepare: jest.fn(async () => ({})),
      complete: jest.fn(async (_input: unknown, result: { content: string }) => result),
      list: jest.fn(async () => ({ files: [], artifacts: [] })),
      publish: jest.fn(),
      capture: jest.fn(async () => true),
      withCodeExecution: async (_agentId, _context, _signal, execute) => execute(),
      prepareTools: jest.fn(async () => undefined),
      actorFor: jest.fn((agentId: string) => ({ agentId, executionId: 'root-run' })),
      close: jest.fn(async () => undefined),
    } satisfies RunFileSession;
  }

  function agent(id: string, extra: Partial<RunAgent> = {}): RunAgent {
    return {
      id,
      name: id,
      description: null,
      avatar: null,
      created_at: 0,
      provider: 'openAI',
      endpoint: 'openAI',
      model: 'gpt-4o',
      model_parameters: {
        model: 'gpt-4o',
        temperature: null,
        maxContextTokens: null,
        max_context_tokens: null,
        max_output_tokens: null,
        top_p: null,
        frequency_penalty: null,
        presence_penalty: null,
      },
      tools: [],
      ...extra,
    };
  }

  const askTool = tool(async () => 'answer', {
    name: 'ask_user_question',
    description: 'Ask the person.',
    schema: z.object({}),
  }) as unknown as StructuredToolInterface;

  /** The copy's inputs as the SDK builds them when the parent spawns it. */
  async function copyOf(session: RunFileSession, parentAgent: RunAgent) {
    await createRun({
      agents: [parentAgent],
      runFiles: session,
      runId: 'root-run',
      conversationId: 'conversation',
      signal: new AbortController().signal,
      hitlCapable: true,
    });
    const config = (Run.create as jest.Mock).mock.calls[0][0] as {
      graphConfig: { agents: BuiltAgentInput[] };
    };
    const parent = config.graphConfig.agents[0];
    const entries = normalizeSubagentConfigEntries(
      parent.subagentConfigs as Parameters<typeof normalizeSubagentConfigEntries>[0],
      { _sourceInputs: parent } as unknown as Parameters<typeof normalizeSubagentConfigEntries>[1],
    );
    const selfEntry = entries.find((entry) => entry.type === 'self');
    expect(selfEntry).toBeDefined();
    const copy = buildChildInputs(
      selfEntry as Parameters<typeof buildChildInputs>[0],
      'parent',
      3,
    ) as unknown as BuiltAgentInput;
    return { parent, copy };
  }

  const identity = {
    rootRunId: 'root-run',
    hookSessionId: 'root-run',
    depth: 1,
    ancestry: [],
  } as unknown as SubagentExecutionContext;

  it('gives a self copy the run-file tools, and only them, once the SDK builds its inputs', async () => {
    const session = makeSession();
    const { parent, copy } = await copyOf(
      session,
      agent('parent', {
        tools: [askTool],
        subagents: { enabled: true, allowSelf: true, shareFiles: true },
      }),
    );
    expect(parent.graphTools?.map((entry) => entry.name)).toContain('ask_user_question');
    expect(copy.graphTools?.map((entry) => entry.name)).toEqual([
      'list_run_files',
      'publish_artifact',
      'read_run_file',
    ]);
    expect(copy.subagentConfigs).toBeUndefined();
    expect(copy.agentId).toBe('parent');
    const signal = new AbortController().signal;
    const listed = await copy.graphTools![0].invoke(
      {},
      { metadata: { executionContext: identity }, signal },
    );
    expect(session.list).toHaveBeenCalledWith('parent', identity, signal);
    expect(JSON.parse(listed)).toEqual({ files: [], artifacts: [] });
  });

  it('keeps a nesting copy to its explicit subagents, never a copy of itself', async () => {
    const { copy } = await copyOf(
      makeSession(),
      agent('parent', {
        subagents: { enabled: true, allowSelf: true, shareFiles: true, agent_ids: ['worker'] },
        subagentAgentConfigs: [agent('worker')],
      }),
    );
    expect(copy.graphTools?.map((entry) => entry.name)).toEqual([
      'list_run_files',
      'publish_artifact',
      'read_run_file',
    ]);
    expect(copy.subagentConfigs?.map((entry) => entry.type)).not.toContain('self');
  });

  it('leaves the self entry to the SDK when the run shares no files', async () => {
    const session = { ...makeSession(), activate: jest.fn(() => false), isActive: () => false };
    await createRun({
      agents: [agent('parent', { subagents: { enabled: true, allowSelf: true } })],
      runFiles: session,
      runId: 'root-run',
      conversationId: 'conversation',
      signal: new AbortController().signal,
    });
    const config = (Run.create as jest.Mock).mock.calls[0][0] as {
      graphConfig: { agents: Array<{ subagentConfigs?: Array<{ type: string; self?: boolean }> }> };
    };
    const selfEntry = config.graphConfig.agents[0].subagentConfigs?.find(
      (entry) => entry.type === 'self',
    );
    expect(selfEntry?.self).toBe(true);
  });
});
