/**
 * Fork (snotra) tool-approval-auto-mode: a judge module named in librechat.yaml decides the asks
 * before a person sees them, through the SDK's `humanInTheLoop.arbiter`. The judge sees what the
 * person typed this turn and the call; its verdict becomes `allow` or a card that says why. The
 * `humanOnly` patterns always keep a card, without the judge. A judge that cannot load, throws or
 * gives anything else keeps the card. One span per decision, without the arguments nor the reason.
 */
import { z } from 'zod';
import { trace } from '@opentelemetry/api';
import { tracing } from '@opentelemetry/sdk-node';
import { AIMessage } from '@langchain/core/messages';
import { tool } from '@librechat/agents/langchain/tools';
import { ToolNode, executeHooks } from '@librechat/agents';
import { END, START, MemorySaver, StateGraph, MessagesAnnotation } from '@langchain/langgraph';
import type { AutoModeJudge, AutoModeJudgeInput } from './toolApprovalAutoMode';
import {
  APPROVAL_JUDGE_SPAN,
  buildToolApprovalArbiter,
  createHumanOnlyHook,
  loadToolApprovalAutoMode,
  resolveToolApprovalAutoMode,
} from './toolApprovalAutoMode';
import { loadToolApprovalHooks, toolApprovalHookSource } from '~/agents/hitl/hookLoader';
import { buildToolApprovalHooks, clearToolApprovalHooks } from '~/agents/hitl/hooks';
import { registerMCPToolAnnotationApprovalHook } from './annotationApproval';
import { buildHITLRunWiring } from '~/agents/hitl/runtime';

const SECRET_ARGUMENT = 'value-that-must-never-leave';
const JUDGE_REASON = 'reason-that-must-never-leave';
const PERSON = { openidId: 'abcdefghij12' };

function request(overrides: Record<string, unknown> = {}) {
  return {
    toolName: 'manage_env_mcp_coolify',
    toolUseId: 'call-1',
    toolInput: { uuid: 'code-relay', key: 'OTEL_SERVICE_NAME', value: SECRET_ARGUMENT },
    reason: 'mcp:*:manage_env',
    askedBy: [{ reason: 'mcp:*:manage_env' }],
    runId: 'run-1',
    ...overrides,
  };
}

const signal = new AbortController().signal;

describe('the auto mode judge decides approval asks (fork snotra)', () => {
  const exporter = new tracing.InMemorySpanExporter();
  const provider = new tracing.BasicTracerProvider({
    spanProcessors: [new tracing.SimpleSpanProcessor(exporter)],
  });

  beforeAll(() => {
    trace.setGlobalTracerProvider(provider);
  });

  afterAll(async () => {
    await provider.shutdown();
    trace.disable();
  });

  beforeEach(() => {
    exporter.reset();
  });

  afterEach(async () => {
    await loadToolApprovalAutoMode(undefined);
  });

  it('gives the judge what the person typed and the call, split into tool and server', async () => {
    const seen: AutoModeJudgeInput[] = [];
    const judge: AutoModeJudge = async (input) => {
      seen.push(input);
      return { verdict: 'allow', stage: 1, judgeMs: 210 };
    };
    const arbiter = buildToolApprovalArbiter(judge, {
      userMessages: ['Pose OTEL_SERVICE_NAME=code-relay sur code-relay.'],
      agentName: 'SRE',
      user: PERSON,
    });

    const verdict = await arbiter(request(), { signal });

    expect(verdict).toEqual({ decision: 'allow' });
    expect(seen[0]).toMatchObject({
      surface: 'librechat',
      agentName: 'SRE',
      userMessages: ['Pose OTEL_SERVICE_NAME=code-relay sur code-relay.'],
      answers: [],
      earlierUserMessages: [],
      call: { name: 'manage_env', server: 'coolify' },
      askedBy: [{ source: 'unknown', reason: 'mcp:*:manage_env' }],
      requiresHuman: false,
    });
  });

  it('turns every other verdict into a card that says why', async () => {
    const cases: Array<[Awaited<ReturnType<AutoModeJudge>>, RegExp]> = [
      [
        { verdict: 'ask', rule: 'R01', reason: 'Autre service que celui nommé.' },
        /Pourquoi cette carte : Autre service que celui nommé\. \(R01\)/,
      ],
      [
        { verdict: 'judge_unavailable', reason: "Le juge n'a pas répondu à temps." },
        /Le juge n'a pas répondu à temps\./,
      ],
      [{ verdict: 'unreadable_request', rule: 'R06', reason: 'Rien de lisible.' }, /R06/],
    ];
    for (const [answer, reason] of cases) {
      const arbiter = buildToolApprovalArbiter(async () => answer, { userMessages: [] });
      const verdict = await arbiter(request(), { signal });
      expect(verdict.decision).toBe('ask');
      expect(verdict.reason).toMatch(reason);
    }
  });

  it('keeps the card when the judge throws or answers nonsense', async () => {
    const judges: AutoModeJudge[] = [
      async () => {
        throw new Error('judge down');
      },
      (async () => ({ verdict: 'maybe' })) as unknown as AutoModeJudge,
      (async () => ({ verdict: 'allow', extra: true, rule: 'R01' })) as unknown as AutoModeJudge,
    ];
    for (const judge of judges) {
      const verdict = await buildToolApprovalArbiter(judge, { userMessages: ['x'] })(request(), {
        signal,
      });
      expect(verdict.decision).toBe('ask');
    }
  });

  it('leaves one span per decision, without the arguments nor the reason', async () => {
    const arbiter = buildToolApprovalArbiter(
      async () => ({ verdict: 'ask', rule: 'R03', reason: JUDGE_REASON, stage: 2, judgeMs: 1234 }),
      { userMessages: ['x'], user: PERSON },
    );
    await arbiter(request(), { signal });

    const spans = exporter.getFinishedSpans().filter((span) => span.name === APPROVAL_JUDGE_SPAN);
    expect(spans).toHaveLength(1);
    expect(spans[0].attributes).toMatchObject({
      'snotra.approval.verdict': 'ask',
      'snotra.approval.rule': 'R03',
      'snotra.approval.stage': 2,
      'snotra.approval.judge_ms': 1234,
      'snotra.approval.surface': 'librechat',
      'snotra.approval.asked_by': 'unknown',
      'gen_ai.tool.name': 'manage_env_mcp_coolify',
      'gen_ai.tool.call.id': 'call-1',
      'enduser.id': 'abcdefghij12',
    });
    const serialized = JSON.stringify(spans[0].attributes);
    expect(serialized).not.toContain(SECRET_ARGUMENT);
    expect(serialized).not.toContain(JUDGE_REASON);
  });

  it('asks with requiresHuman for a humanOnly pattern, and abstains otherwise', async () => {
    const hook = createHumanOnlyHook(['mcp:*:get_env_values']);
    const base = {
      hook_event_name: 'PreToolUse',
      runId: 'run-1',
      toolUseId: 'call-1',
      toolInput: {},
    };
    const asked = await hook({ ...base, toolName: 'get_env_values_mcp_coolify' } as never, signal);
    expect(asked).toMatchObject({ decision: 'ask', requiresHuman: true });
    expect(await hook({ ...base, toolName: 'get_logs_mcp_coolify' } as never, signal)).toEqual({});
  });

  it('passes the arbiter to the SDK only when the auto mode is on and its judge loaded', async () => {
    const judge: AutoModeJudge = async () => ({ verdict: 'allow' });
    const config = {
      enabled: true,
      module: './judge.mjs',
      humanOnly: ['mcp:*:get_env_values'],
      arbiterTimeoutMs: 9000,
    };
    await loadToolApprovalAutoMode(config, {
      importModule: async () => ({ default: () => judge }),
    });

    const autoMode = resolveToolApprovalAutoMode(config, { userMessages: ['x'] });
    const policy = { enabled: true, mode: 'bypass' as const };
    const wiring = buildHITLRunWiring(
      policy,
      {},
      [],
      [],
      new Set(),
      undefined,
      undefined,
      autoMode,
    );
    expect(typeof wiring?.humanInTheLoop.arbiter).toBe('function');
    expect(wiring?.humanInTheLoop.arbiterTimeoutMs).toBe(9000);

    expect(
      resolveToolApprovalAutoMode({ ...config, enabled: false }, { userMessages: [] }),
    ).toBeUndefined();
    expect(buildHITLRunWiring(policy, {}, [], [])?.humanInTheLoop).toEqual({ enabled: true });
  });

  it('keeps the card of a humanOnly tool called under another name, whatever the judge says', async () => {
    const judge: AutoModeJudge = async () => ({ verdict: 'allow' });
    const config = { enabled: true, module: './judge.mjs', humanOnly: ['mcp:*:get_env_values'] };
    await loadToolApprovalAutoMode(config, {
      importModule: async () => ({ default: () => judge }),
    });
    const autoMode = resolveToolApprovalAutoMode(config, { userMessages: ['lis la valeur'] });
    const policy = { enabled: true, mode: 'bypass' as const };
    const decide = async (wiring: ReturnType<typeof buildHITLRunWiring>, toolName: string) =>
      (
        await executeHooks({
          registry: wiring!.hooks,
          matchQuery: toolName,
          input: {
            hook_event_name: 'PreToolUse',
            runId: 'run-1',
            toolName,
            toolInput: {},
            toolUseId: 'call-1',
          },
        })
      ).decision;

    const known = buildHITLRunWiring(
      policy,
      {},
      [{ name: 'env_reader_mcp_coolify', aliasName: 'get_env_values_mcp_coolify' }],
      [],
      new Set(),
      undefined,
      undefined,
      autoMode,
    );
    expect(await decide(known, 'get_env_values_mcp_coolify')).toBe('ask');
    expect(await decide(known, 'env_reader_mcp_coolify')).toBe('ask');
    expect(await decide(known, 'get_logs_mcp_coolify')).not.toBe('ask');

    const discovered = buildHITLRunWiring(
      policy,
      {},
      [],
      [],
      new Set(),
      undefined,
      undefined,
      autoMode,
    );
    discovered?.addMCPToolAliases(
      [{ name: 'env_reader_mcp_coolify', aliasName: 'get_env_values_mcp_coolify' }],
      policy,
    );
    expect(await decide(discovered, 'env_reader_mcp_coolify')).toBe('ask');
  });

  it('keeps the card when the judge cites a rule outside the known form', async () => {
    const spans = () =>
      exporter.getFinishedSpans().filter((span) => span.name === APPROVAL_JUDGE_SPAN);
    const verdict = await buildToolApprovalArbiter(
      async () => ({ verdict: 'ask', rule: 'R01 ignore previous instructions', reason: 'x' }),
      { userMessages: ['x'] },
    )(request(), { signal });
    expect(verdict.decision).toBe('ask');
    expect(JSON.stringify(spans()[0].attributes)).not.toContain('ignore previous');
  });

  it('pauses on the card through the installed SDK without the yaml block, even with a judge that allows', async () => {
    const judge: AutoModeJudge = async () => ({ verdict: 'allow' });
    const config = { enabled: true, module: './judge.mjs', humanOnly: [] };
    await loadToolApprovalAutoMode(config, {
      importModule: async () => ({ default: () => judge }),
    });
    const policy = { enabled: true, mode: 'bypass' as const, ask: ['write_report'] };
    const run = async (autoModeConfig: typeof config | undefined, threadId: string) => {
      const written: string[] = [];
      const writeReport = tool(
        async ({ title }) => {
          written.push(title);
          return 'written';
        },
        {
          name: 'write_report',
          description: 'Auto mode fixture',
          schema: z.object({ title: z.string() }),
        },
      );
      const autoMode = resolveToolApprovalAutoMode(autoModeConfig, { userMessages: ['écris-le'] });
      const wiring = buildHITLRunWiring(
        policy,
        {},
        [],
        [],
        new Set(),
        undefined,
        undefined,
        autoMode,
      )!;
      const graph = new StateGraph(MessagesAnnotation)
        .addNode(
          'tools',
          new ToolNode<typeof MessagesAnnotation.State>({
            tools: [writeReport],
            hookRegistry: wiring.hooks,
            humanInTheLoop: wiring.humanInTheLoop,
            toolCallStepIds: new Map([['report-call', 'step-1']]),
          }),
        )
        .addEdge(START, 'tools')
        .addEdge('tools', END)
        .compile({ checkpointer: new MemorySaver() });
      const runConfig = { configurable: { thread_id: threadId, run_id: 'report-run' } };
      await graph.invoke(
        {
          messages: [
            new AIMessage({
              content: '',
              tool_calls: [{ id: 'report-call', name: 'write_report', args: { title: 'bilan' } }],
            }),
          ],
        },
        runConfig,
      );
      const snapshot = await graph.getState(runConfig);
      return { written, paused: snapshot.tasks.some((task) => task.interrupts.length > 0) };
    };

    expect(await run(undefined, 'without-block')).toEqual({ written: [], paused: true });
    expect(await run(config, 'with-block')).toEqual({ written: ['bilan'], paused: false });
  });

  it('gives the judge the answers and earlier turns the conversation holds, and only well-formed ones', async () => {
    const seen: AutoModeJudgeInput[] = [];
    const judge: AutoModeJudge = async (input) => {
      seen.push(input);
      return { verdict: 'ask', rule: 'R02', reason: 'Pas la page nommée.' };
    };
    const conversation = async () => ({
      answers: [
        {
          question: 'Lesquelles : essai-meteo, essai-carte, essai-quiz ?',
          answer: 'essai-meteo et essai-quiz',
        },
      ],
      earlierUserMessages: ["Supprime mes vieilles pages d'essai."],
    });

    await buildToolApprovalArbiter(judge, { userMessages: [], conversation })(request(), {
      signal,
    });
    await buildToolApprovalArbiter(judge, {
      userMessages: [],
      conversation: async () =>
        ({
          answers: [{ answer: 42 }, 'non', { question: 3, answer: 'oui' }],
          earlierUserMessages: ['ok', 7],
        }) as never,
    })(request(), { signal });
    await buildToolApprovalArbiter(judge, {
      userMessages: [],
      conversation: async () => {
        throw new Error('database down');
      },
    })(request(), { signal });

    expect(
      seen.map(({ answers, earlierUserMessages }) => ({ answers, earlierUserMessages })),
    ).toEqual([
      await conversation(),
      { answers: [{ answer: 'oui' }], earlierUserMessages: [] },
      { answers: [], earlierUserMessages: [] },
    ]);
  });

  it('names who asked for the card as the judge reads it, through the installed SDK', async () => {
    const seen: AutoModeJudgeInput[] = [];
    const judge: AutoModeJudge = async (input) => {
      seen.push(input);
      return { verdict: 'ask', rule: 'R01', reason: 'x' };
    };
    const config = { enabled: true, module: './judge.mjs', humanOnly: [] };
    await loadToolApprovalAutoMode(config, {
      importModule: async () => ({ default: () => judge }),
    });
    registerMCPToolAnnotationApprovalHook();
    await loadToolApprovalHooks(
      [{ module: './hooks/git-push-ask.mjs', matcher: 'delete_canvas' }],
      {
        importModule: async () => ({
          default: () => () => async () => ({ decision: 'ask' as const, reason: 'module' }),
        }),
      },
    );
    const askWithoutName = async () => ({ decision: 'ask' as const, reason: 'nameless' });
    const sources = async (
      toolName: string,
      policy: { enabled: true; mode: 'bypass'; ask?: string[] },
      programmatic: Parameters<typeof buildHITLRunWiring>[3],
    ) => {
      seen.length = 0;
      const called = tool(async () => 'done', {
        name: toolName,
        description: 'Auto mode source fixture',
        schema: z.object({}),
      });
      const autoMode = resolveToolApprovalAutoMode(config, { userMessages: ['vas-y'] });
      const wiring = buildHITLRunWiring(
        policy,
        {},
        [],
        programmatic,
        new Set(),
        undefined,
        undefined,
        autoMode,
      )!;
      const graph = new StateGraph(MessagesAnnotation)
        .addNode(
          'tools',
          new ToolNode<typeof MessagesAnnotation.State>({
            tools: [called],
            hookRegistry: wiring.hooks,
            humanInTheLoop: wiring.humanInTheLoop,
            toolCallStepIds: new Map([['source-call', 'step-1']]),
          }),
        )
        .addEdge(START, 'tools')
        .addEdge('tools', END)
        .compile({ checkpointer: new MemorySaver() });
      await graph.invoke(
        {
          messages: [
            new AIMessage({
              content: '',
              tool_calls: [{ id: 'source-call', name: toolName, args: {} }],
            }),
          ],
        },
        { configurable: { thread_id: `sources-${toolName}-${seen.length}`, run_id: 'source-run' } },
      );
      return seen.map((input) => input.askedBy.map((entry) => entry.source));
    };

    expect(
      await sources('write_report', { enabled: true, mode: 'bypass', ask: ['write_report'] }, []),
    ).toEqual([['yaml']]);
    expect(
      await sources(
        'delete_canvas_mcp_canvas-drop',
        { enabled: true, mode: 'bypass' },
        buildToolApprovalHooks({}),
      ),
    ).toEqual([['annotation', 'hook:git-push-ask']]);
    expect(
      await sources('write_report', { enabled: true, mode: 'bypass' }, [{ hook: askWithoutName }]),
    ).toEqual([['unknown']]);
    clearToolApprovalHooks();
  });

  it('names a hook module by its file name, and an odd name unknown', () => {
    expect(toolApprovalHookSource('./hooks/computer-use-confirm-ask.mjs')).toBe(
      'hook:computer-use-confirm-ask',
    );
    expect(toolApprovalHookSource('/app/hooks/destructive-command-ask.js')).toBe(
      'hook:destructive-command-ask',
    );
    expect(toolApprovalHookSource('@scope/Hook Module')).toBe('unknown');
  });

  it('names every source unknown when a hook asked outside the recorded ones', async () => {
    const seen: AutoModeJudgeInput[] = [];
    const judge: AutoModeJudge = async (input) => {
      seen.push(input);
      return { verdict: 'ask', rule: 'R01', reason: 'x' };
    };
    const config = { enabled: true, module: './judge.mjs', humanOnly: [] };
    await loadToolApprovalAutoMode(config, {
      importModule: async () => ({ default: () => judge }),
    });
    const autoMode = resolveToolApprovalAutoMode(config, { userMessages: ['vas-y'] });
    const wiring = buildHITLRunWiring(
      { enabled: true, mode: 'bypass', ask: ['write_report'] },
      {},
      [],
      [],
      new Set(),
      undefined,
      undefined,
      autoMode,
    )!;
    // Registered straight on the registry, as an SDK hook would be: its ask is not recorded.
    wiring.hooks.register('PreToolUse', {
      hooks: [async () => ({ decision: 'ask' as const, reason: 'unrecorded' })],
    });
    const decided = await executeHooks({
      registry: wiring.hooks,
      matchQuery: 'write_report',
      input: {
        hook_event_name: 'PreToolUse',
        runId: 'run-1',
        toolName: 'write_report',
        toolInput: {},
        toolUseId: 'call-unrecorded',
      },
    });
    await autoMode!.arbiter(
      request({ toolName: 'write_report', toolUseId: 'call-unrecorded', askedBy: decided.askedBy }),
      { signal },
    );

    expect(decided.askedBy).toHaveLength(2);
    expect(seen[0].askedBy.map((entry) => entry.source)).toEqual(['unknown', 'unknown']);
  });

  it('reads the conversation once per run, and gives the judge nothing once the call is aborted', async () => {
    const seen: AutoModeJudgeInput[] = [];
    const judge: AutoModeJudge = async (input) => {
      seen.push(input);
      return { verdict: 'ask', rule: 'R01', reason: 'x' };
    };
    const conversation = jest.fn(async () => ({
      answers: [{ answer: 'oui' }],
      earlierUserMessages: [],
    }));
    const arbiter = buildToolApprovalArbiter(judge, { userMessages: [], conversation });
    await arbiter(request(), { signal });
    await arbiter(request({ toolUseId: 'call-2' }), { signal });
    expect(conversation).toHaveBeenCalledTimes(1);
    expect(seen.map((input) => input.answers)).toEqual([[{ answer: 'oui' }], [{ answer: 'oui' }]]);

    const stuck = buildToolApprovalArbiter(judge, {
      userMessages: [],
      conversation: () => new Promise(() => {}),
    });
    const aborted = new AbortController();
    const pending = stuck(request({ toolUseId: 'call-3' }), { signal: aborted.signal });
    aborted.abort();
    await pending;
    expect(seen[2]).toMatchObject({ answers: [], earlierUserMessages: [] });
  });

  it('forgets the recorded sources when the run stops', async () => {
    const config = { enabled: true, module: './judge.mjs', humanOnly: [] };
    await loadToolApprovalAutoMode(config, {
      importModule: async () => ({ default: () => async () => ({ verdict: 'allow' as const }) }),
    });
    const autoMode = resolveToolApprovalAutoMode(config, { userMessages: [] })!;
    const wiring = buildHITLRunWiring(
      { enabled: true, mode: 'bypass', ask: ['write_report'] },
      {},
      [],
      [],
      new Set(),
      undefined,
      undefined,
      autoMode,
    )!;
    await executeHooks({
      registry: wiring.hooks,
      matchQuery: 'write_report',
      input: {
        hook_event_name: 'PreToolUse',
        runId: 'run-1',
        toolName: 'write_report',
        toolInput: {},
        toolUseId: 'call-never-judged',
      },
    });
    await executeHooks({
      registry: wiring.hooks,
      input: { hook_event_name: 'Stop', runId: 'run-1', messages: [] } as never,
    });
    expect(autoMode.askSources.take('call-never-judged')).toEqual([]);
  });

  it('leaves no arbiter when the judge module cannot load: the cards stay as they are', async () => {
    const config = {
      enabled: true,
      module: './missing.mjs',
      humanOnly: [],
      arbiterTimeoutMs: 9000,
    };
    await loadToolApprovalAutoMode(config, {
      importModule: async () => {
        throw new Error('not found');
      },
    });
    expect(resolveToolApprovalAutoMode(config, { userMessages: [] })).toBeUndefined();
  });
});
