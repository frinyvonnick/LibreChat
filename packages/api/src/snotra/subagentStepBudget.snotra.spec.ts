import { z } from 'zod';
import { tool } from '@langchain/core/tools';
import { HumanMessage } from '@langchain/core/messages';
import { ChatGenerationChunk } from '@langchain/core/outputs';
import { AIMessageChunk } from '@librechat/agents/langchain/messages';
import { Constants, FakeChatModel, GraphEvents, Providers } from '@librechat/agents';
import type { EventHandler, PostToolBatchHookInput } from '@librechat/agents';
import type { BaseMessage } from '@librechat/agents/langchain/messages';
import {
  createSubagentStepBudgetHook,
  createSubagentRecursionLimitResolver,
} from './subagentStepBudget';
import { createToolExecuteHandler } from '~/agents/handlers';
import { createRun } from '~/agents/run';

function batch(overrides: Partial<PostToolBatchHookInput> = {}): PostToolBatchHookInput {
  return {
    hook_event_name: 'PostToolBatch',
    runId: 'child-run',
    agentId: 'researcher',
    executionContext: { rootRunId: 'root', hookSessionId: 'exec-1', depth: 1, ancestry: [] },
    entries: [
      { toolName: 'fetch', toolInput: {}, toolUseId: 'call', status: 'success', toolOutput: 'ok' },
    ],
    ...overrides,
  };
}

/** A child's execution context as the SDK builds it: the parent's run as hook session. */
function childContext(subagentRunId: string): PostToolBatchHookInput['executionContext'] {
  return {
    rootRunId: 'root-run',
    hookSessionId: 'root-run',
    depth: 1,
    ancestry: [
      {
        subagentRunId,
        subagentType: 'self',
        subagentKind: 'agent',
        subagentAgentId: 'researcher',
        parentRunId: 'root-run',
        parentAgentId: 'researcher',
      },
    ],
  };
}

async function notice(
  hook: ReturnType<typeof createSubagentStepBudgetHook>,
  input: PostToolBatchHookInput,
): Promise<string | undefined> {
  const output = await hook(input, new AbortController().signal);
  return output.additionalContext;
}

describe('createSubagentStepBudgetHook', () => {
  it('warns a subagent against its own limit, not the root one', async () => {
    const limits: string[] = [];
    const hook = createSubagentStepBudgetHook({
      resolveRecursionLimit: (agentId) => {
        limits.push(agentId);
        return 9;
      },
    });

    expect(await notice(hook, batch())).toContain('about 3 more tool-calling rounds');
    expect(await notice(hook, batch())).toContain('about 2 more tool-calling rounds');
    expect(limits[0]).toBe('researcher');
  });

  it('counts each execution apart, two copies of one agent included', async () => {
    const hook = createSubagentStepBudgetHook({ resolveRecursionLimit: () => 11 });
    /** As the SDK builds them: both copies carry the parent run as hookSessionId. */
    const first = batch({ executionContext: childContext('child-run-a') });
    const second = batch({ executionContext: childContext('child-run-b') });

    expect(await notice(hook, first)).toBeUndefined();
    expect(await notice(hook, second)).toBeUndefined();
    expect(await notice(hook, first)).toContain('about 3 more');
    expect(await notice(hook, second)).toContain('about 3 more');
  });

  it('keeps counting one execution without its lineage on its hook session', async () => {
    const hook = createSubagentStepBudgetHook({ resolveRecursionLimit: () => 11 });
    const second = batch({
      executionContext: { rootRunId: 'root', hookSessionId: 'exec-2', depth: 1, ancestry: [] },
    });

    expect(await notice(hook, batch())).toBeUndefined();
    expect(await notice(hook, second)).toBeUndefined();
    expect(await notice(hook, batch())).toContain('about 3 more');
    expect(await notice(hook, second)).toContain('about 3 more');
  });

  it('leaves the root turn and empty batches to the upstream hook', async () => {
    const hook = createSubagentStepBudgetHook({ resolveRecursionLimit: () => 5 });

    expect(await notice(hook, batch({ agentId: undefined }))).toBeUndefined();
    expect(await notice(hook, batch({ entries: [] }))).toBeUndefined();
    expect(await notice(hook, batch())).toContain('1 more tool-calling round');
  });
});

describe('createSubagentRecursionLimitResolver', () => {
  it('gives each agent of the tree the limit the SDK gives its child run', () => {
    const member = { id: 'member', recursion_limit: 30 };
    const lazy = { id: 'lazy', recursion_limit: 61 };
    const named = { id: 'named', recursion_limit: 100, lazySubagentConfigs: [lazy] };
    const root = {
      id: 'root',
      recursion_limit: 200,
      subagentAgentConfigs: [named],
      subagentGraphConfigs: [{ memberConfigs: [member] }],
    };
    const resolve = createSubagentRecursionLimitResolver([root], undefined);

    expect(resolve('named')).toBe(99);
    expect(resolve('lazy')).toBe(60);
    expect(resolve('member')).toBe(30);
    expect(resolve('root')).toBe(198);
  });

  it('falls back to the default limit for an agent it never saw', () => {
    const resolve = createSubagentRecursionLimitResolver([], undefined);

    expect(resolve('unknown')).toBe(48);
  });
});

function text(message: BaseMessage): string {
  return typeof message.content === 'string' ? message.content : JSON.stringify(message.content);
}

const TASKS = {
  first: 'Research task: price the electric car.',
  second: 'Research task: price the hybrid car.',
} as const;
type TaskKey = keyof typeof TASKS;
type Delegation = 'single' | 'sequential' | 'parallel';
const FETCH_PAGE = 'fetch_page';

function chunkOfCalls(calls: { id: string; name: string; args: unknown }[]): ChatGenerationChunk {
  return new ChatGenerationChunk({
    text: '',
    message: new AIMessageChunk({
      content: '',
      tool_call_chunks: calls.map((call, index) => ({
        id: call.id,
        name: call.name,
        args: JSON.stringify(call.args),
        index,
      })),
    }),
  });
}

function research(key: TaskKey) {
  return {
    id: `call_${key}`,
    name: Constants.SUBAGENT,
    args: { subagent_type: 'researcher', description: TASKS[key] },
  };
}

/**
 * Each researcher run never stops calling a tool, and the model notes what each one read, run
 * by run. The orchestrator delegates one run, two runs one after the other, or two runs in the
 * same batch, then reports.
 */
class Researching extends FakeChatModel {
  readonly prompts: Record<TaskKey, string[]> = { first: [], second: [] };

  constructor(private readonly delegation: Delegation) {
    super({ responses: ['unused'] });
  }

  async *_streamResponseChunks(messages: BaseMessage[]): AsyncGenerator<ChatGenerationChunk> {
    const transcript = messages.map(text).join('\n');
    /** A researcher run starts from its task; the orchestrator starts from "Begin.". */
    const task = messages.find((message) => message.getType() === 'human');
    const key = (Object.keys(TASKS) as TaskKey[]).find(
      (candidate) => task != null && text(task).includes(TASKS[candidate]),
    );
    if (key != null) {
      this.prompts[key].push(transcript);
      const round = this.prompts[key].length;
      yield chunkOfCalls([
        { id: `fetch_${key}_${round}`, name: FETCH_PAGE, args: { url: 'https://example.org' } },
      ]);
      return;
    }
    const results = messages.filter((message) => message.getType() === 'tool');
    if (this.delegation === 'parallel' && results.length === 0) {
      yield chunkOfCalls([research('first'), research('second')]);
      return;
    }
    if (results.length === 0) {
      yield chunkOfCalls([research('first')]);
      return;
    }
    if (this.delegation === 'sequential' && results.length === 1) {
      yield chunkOfCalls([research('second')]);
      return;
    }
    yield this._createResponseChunk(`Reported: ${results.map(text).join(' / ')}`);
  }
}

function makeAgent(id: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    name: id,
    provider: Providers.OPENAI,
    endpoint: Providers.OPENAI,
    instructions: `You are ${id}.`,
    tools: [],
    maxContextTokens: 100_000,
    model_parameters: { model: 'gpt-4o', apiKey: 'test' },
    ...extra,
  };
}

async function delegate(delegation: Delegation): Promise<Researching> {
  /** Executed through the run's tool event, as LibreChat runs its tools in production. */
  const fetchPage = tool(async () => 'A page about cars.', {
    name: FETCH_PAGE,
    description: 'Fetch a web page.',
    schema: z.object({ url: z.string() }),
  });
  const researcher = makeAgent('researcher', {
    recursion_limit: 9,
    toolDefinitions: [
      {
        name: FETCH_PAGE,
        description: 'Fetch a web page.',
        parameters: { type: 'object', properties: { url: { type: 'string' } } },
      },
    ],
  });
  const orchestrator = makeAgent('orchestrator', {
    recursion_limit: 50,
    subagents: { enabled: true, agent_ids: ['researcher'] },
    subagentAgentConfigs: [researcher],
  });
  const handlers: Record<string, EventHandler> = {
    [GraphEvents.ON_SUBAGENT_UPDATE]: { handle: () => undefined },
    [GraphEvents.ON_TOOL_EXECUTE]: createToolExecuteHandler({
      loadTools: async () => ({ loadedTools: [fetchPage] }),
    }),
  };
  const messages = [new HumanMessage('Begin.')];
  const run = await createRun({
    agents: [orchestrator] as never,
    messages,
    runId: `subagent-step-budget-${delegation}`,
    signal: new AbortController().signal,
    customHandlers: handlers,
    streaming: true,
    streamUsage: true,
  });
  if (!run.Graph) {
    throw new Error('Missing graph');
  }
  const model = new Researching(delegation);
  run.Graph.overrideModel = model;
  run.Graph.setSubagentModelOverride(model);
  await run.processStream(
    { messages },
    {
      configurable: { thread_id: `subagent-step-budget-${delegation}` },
      recursionLimit: 50,
      version: 'v2',
    },
  );
  return model;
}

/** The latest notice each of a run's first three model calls read, `null` for none. */
function countdown(prompts: string[]): (string | null)[] {
  const notices =
    /about \d more tool-calling rounds|\d more tool-calling round\b|no tool-calling budget left/g;
  return prompts.slice(0, 3).map((prompt) => {
    const found = [...prompt.matchAll(notices)];
    return found[found.length - 1]?.[0] ?? null;
  });
}

/** No notice on its first call, then its own countdown from 3. */
const OWN_COUNTDOWN = [
  null,
  'about 3 more tool-calling rounds',
  'about 2 more tool-calling rounds',
];

describe('a subagent running out of steps', () => {
  it('reads the notice before its limit, counted on its own limit', async () => {
    const model = await delegate('single');

    expect(countdown(model.prompts.first)).toEqual(OWN_COUNTDOWN);
  }, 60_000);

  it('gives a second run of the same agent its own count, one after the other', async () => {
    const model = await delegate('sequential');

    expect(countdown(model.prompts.first)).toEqual(OWN_COUNTDOWN);
    expect(countdown(model.prompts.second)).toEqual(OWN_COUNTDOWN);
  }, 60_000);

  it('gives two runs of the same agent their own count, in the same batch', async () => {
    const model = await delegate('parallel');

    expect(countdown(model.prompts.first)).toEqual(OWN_COUNTDOWN);
    expect(countdown(model.prompts.second)).toEqual(OWN_COUNTDOWN);
  }, 60_000);
});
