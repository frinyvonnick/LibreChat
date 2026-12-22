import type { IConversationGoal } from '@librechat/data-schemas';
import type { ConversationGoalServiceDeps, GoalTurnEnd } from './service';
import type { AgentContinueTriggerEnvelope } from '../triggers/envelope';
import { createConversationGoalService, GOAL_CONTINUE_SOURCE } from './service';
import { AgentTriggerExecutionError } from '../triggers/host';

const goalConfig = {
  enabled: true,
  evaluator: {
    endpoint: 'Box',
    model: 'qwen',
    maxOutputTokens: 300,
    timeoutMs: 5_000,
    transcriptMaxChars: 4_000,
  },
  maxRelaunches: 3,
  maxDurationMs: 3_600_000,
  maxTurnsWithoutTool: 2,
};
const appConfig = { endpoints: { agents: { goal: goalConfig } } };

type Message = {
  messageId: string;
  parentMessageId?: string;
  isCreatedByUser: boolean;
  text: string;
  createdAt: Date;
  content?: unknown[];
};

function harness(verdicts: string[] = []) {
  let clock = new Date('2026-12-21T10:00:00Z').getTime();
  const goals = new Map<string, IConversationGoal>();
  const messages: Message[] = [];
  const enqueued: Array<{ envelope: AgentContinueTriggerEnvelope; options?: unknown }> = [];
  const complete = jest.fn(async () => {
    const next = verdicts.shift();
    if (next == null) {
      throw new Error('no verdict left');
    }
    return next;
  });
  let job: { status?: string; metadata?: Record<string, unknown> } | null = null;
  let background: 'none' | 'running' | 'unreadable' = 'none';
  const key = (user: string, conversationId: string) => `${user}:${conversationId}`;
  const matches = (goal: IConversationGoal, expected: Record<string, unknown>) =>
    Object.entries(expected).every(([field, value]) =>
      Array.isArray(value)
        ? value.includes(goal[field as keyof IConversationGoal])
        : goal[field as keyof IConversationGoal] === value,
    );

  const deps: ConversationGoalServiceDeps = {
    methods: {
      getConversationGoal: async (user, conversationId) =>
        goals.get(key(user, conversationId)) ?? null,
      startConversationGoal: async (input) => {
        const goal: IConversationGoal = {
          user: input.user,
          conversationId: input.conversationId,
          agentId: input.agentId,
          condition: input.condition,
          status: 'active',
          startedAt: input.startedAt ?? new Date(clock),
          relaunches: 0,
          pendingRelaunch: null,
          turnsWithoutTool: 0,
          budget: input.budget,
        };
        goals.set(key(input.user, input.conversationId), goal);
        return goal;
      },
      updateConversationGoal: async (user, conversationId, patch, expected = {}) => {
        const goal = goals.get(key(user, conversationId));
        if (goal == null || !matches(goal, expected as Record<string, unknown>)) {
          return null;
        }
        const next = { ...goal, ...patch };
        goals.set(key(user, conversationId), next);
        return next;
      },
      listPendingAgentBackgroundToolCompletions: async (input) => {
        if (background === 'unreadable') {
          throw new Error('mongo is down');
        }
        expect(input).toMatchObject({ user: 'user-1', conversationId: 'convo-1' });
        const running = {
          deliveryKey: 'background-1',
          taskId: 'task-1',
          toolCallId: 'call-1',
          toolName: 'bash',
          dispatchedAt: new Date(clock),
          claimedByWakeup: false,
        };
        return {
          completions: background === 'running' ? [running] : [],
          dead: [],
          truncated: false,
        };
      },
      getMessages: async (_filter, _select, options) => {
        const sort = (options?.sort ?? {}) as Record<string, number>;
        const ordered = sort.createdAt === -1 ? [...messages].reverse() : [...messages];
        return (options?.limit ? ordered.slice(0, options.limit) : ordered) as never;
      },
    },
    enqueue: async (envelope, options) => {
      enqueued.push({ envelope: envelope as AgentContinueTriggerEnvelope, options });
      return { deliveryKey: `delivery-${enqueued.length}` };
    },
    getGenerationJob: async () => job as never,
    createCompletion: () => complete,
    now: () => clock,
  };
  const service = createConversationGoalService(deps);

  let sequence = 0;
  const say = (isCreatedByUser: boolean, text: string, content?: unknown[]) => {
    sequence += 1;
    const message: Message = {
      messageId: `m${sequence}`,
      parentMessageId: messages[messages.length - 1]?.messageId,
      isCreatedByUser,
      text,
      createdAt: new Date(clock + sequence),
      content,
    };
    messages.push(message);
    return message;
  };
  const turn = (
    userText: string,
    reply: { content?: unknown[]; outcome?: GoalTurnEnd['outcome'] } = {},
  ): GoalTurnEnd => {
    say(true, userText);
    const response = say(false, 'working', reply.content ?? [toolCall('bash')]);
    return {
      appConfig: appConfig as never,
      userId: 'user-1',
      conversationId: 'convo-1',
      agentId: 'agent_1',
      userText,
      responseMessageId: response.messageId,
      responseContent: response.content,
      outcome: reply.outcome ?? 'completed',
    };
  };

  return {
    service,
    goals,
    enqueued,
    complete,
    messages,
    turn,
    say,
    goal: () => goals.get(key('user-1', 'convo-1')),
    setBackground: (value: typeof background) => {
      background = value;
    },
    setJob: (value: typeof job) => {
      job = value;
    },
    tick: (ms: number) => {
      clock += ms;
    },
  };
}

const toolCall = (name: string) => ({ type: 'tool_call', tool_call: { name, args: '{}' } });
const verdict = (value: string, reason = value) => JSON.stringify({ verdict: value, reason });
const context = (idempotencyKey = 'delivery-1') => ({ idempotencyKey });

describe('conversation goal service: turn end', () => {
  it('sets the goal from a /goal message and queues a relaunch while it is not met', async () => {
    const h = harness([verdict('not_yet', 'tests still fail')]);

    await h.service.handleTurnEnd(h.turn('/goal all tests pass'));

    expect(h.goal()).toMatchObject({
      condition: 'all tests pass',
      status: 'active',
      relaunches: 1,
      pendingRelaunch: 1,
      lastVerdict: { verdict: 'not_yet', reason: 'tests still fail' },
    });
    expect(h.enqueued).toHaveLength(1);
    const { envelope } = h.enqueued[0];
    expect(envelope).toMatchObject({
      mode: 'continue',
      principal: { userId: 'user-1' },
      event: { source: { type: 'internal', id: GOAL_CONTINUE_SOURCE } },
      target: { agentId: 'agent_1', conversationId: 'convo-1', parentMessageId: 'm2' },
    });
    expect(envelope.input).toContain('relaunch 1/3: tests still fail');
    expect(envelope.input).toContain('all tests pass');
    expect(envelope.input).toContain('2 tours de suite sans appeler d’outil');
  });

  it('ends the goal when the evaluator finds it met or impossible', async () => {
    const met = harness([verdict('met', 'all green')]);
    await met.service.handleTurnEnd(met.turn('/goal all tests pass'));
    expect(met.goal()).toMatchObject({ status: 'met', lastVerdict: { reason: 'all green' } });
    expect(met.enqueued).toHaveLength(0);

    const impossible = harness([verdict('impossible', 'no such repo')]);
    await impossible.service.handleTurnEnd(impossible.turn('/goal ship'));
    expect(impossible.goal()).toMatchObject({ status: 'impossible' });
    expect(impossible.enqueued).toHaveLength(0);
  });

  it('pauses on an unreadable evaluation and an unreachable evaluator', async () => {
    const unreadable = harness(['sure, looks good']);
    await unreadable.service.handleTurnEnd(unreadable.turn('/goal ship'));
    expect(unreadable.goal()).toMatchObject({ status: 'paused' });
    expect(unreadable.enqueued).toHaveLength(0);

    const unreachable = harness([]);
    await unreachable.service.handleTurnEnd(unreachable.turn('/goal ship'));
    expect(unreachable.goal()).toMatchObject({
      status: 'paused',
      lastVerdict: { reason: expect.stringContaining('no verdict left') },
    });
  });

  it('applies the rules before asking the model', async () => {
    const h = harness();
    await h.service.handleTurnEnd(h.turn('/goal ship', { outcome: 'aborted' }));
    expect(h.goal()).toMatchObject({ status: 'paused' });
    expect(h.complete).not.toHaveBeenCalled();

    const asked = harness();
    await asked.service.handleTurnEnd(
      asked.turn('/goal ship', { content: [toolCall('ask_user_question')] }),
    );
    expect(asked.goal()).toMatchObject({ status: 'waiting_for_human' });
    expect(asked.complete).not.toHaveBeenCalled();
  });

  it('stops at the relaunch budget', async () => {
    const h = harness([verdict('not_yet'), verdict('not_yet'), verdict('not_yet')]);
    await h.service.handleTurnEnd(h.turn('/goal ship'));
    for (const relaunch of [1, 2, 3]) {
      await h.service.handleTurnEnd(h.turn(h.enqueued[relaunch - 1].envelope.input));
    }
    expect(h.enqueued).toHaveLength(3);
    expect(h.goal()).toMatchObject({ status: 'budget_exhausted', relaunches: 3 });
    expect(h.complete).toHaveBeenCalledTimes(3);
  });

  it('pauses after turns that call no tool', async () => {
    const h = harness([verdict('not_yet')]);
    await h.service.handleTurnEnd(h.turn('/goal ship', { content: [] }));
    expect(h.goal()).toMatchObject({ status: 'active', turnsWithoutTool: 1 });
    await h.service.handleTurnEnd(h.turn(h.enqueued[0].envelope.input, { content: [] }));
    expect(h.goal()).toMatchObject({ status: 'paused', turnsWithoutTool: 2 });
    expect(h.enqueued).toHaveLength(1);
  });

  it('resumes a goal waiting for the person on their next message', async () => {
    const h = harness([verdict('waiting_for_human', 'needs a token'), verdict('not_yet')]);
    await h.service.handleTurnEnd(h.turn('/goal ship'));
    expect(h.goal()).toMatchObject({ status: 'waiting_for_human' });

    await h.service.handleTurnEnd(h.turn('here is the token'));
    expect(h.goal()).toMatchObject({ status: 'active', relaunches: 1 });
    expect(h.enqueued).toHaveLength(1);
  });

  it('does nothing without a goal, after a final verdict or when the feature is off', async () => {
    const h = harness();
    await h.service.handleTurnEnd(h.turn('hello'));
    expect(h.goal()).toBeUndefined();

    await h.service.handleTurnEnd({ ...h.turn('/goal ship'), appConfig: {} as never });
    expect(h.goal()).toBeUndefined();

    const done = harness([verdict('met')]);
    await done.service.handleTurnEnd(done.turn('/goal ship'));
    await done.service.handleTurnEnd(done.turn('thanks'));
    expect(done.complete).toHaveBeenCalledTimes(1);
  });

  it('refuses an agent that cannot be relaunched and pauses with the reason', async () => {
    const h = harness();
    await h.service.handleTurnEnd({ ...h.turn('/goal ship'), agentId: undefined });
    expect(h.goal()).toMatchObject({ status: 'paused' });
    expect(h.enqueued).toHaveLength(0);
  });
});

describe('conversation goal service: clear and status', () => {
  it('clears an active goal so its queued relaunch settles', async () => {
    const h = harness([verdict('not_yet')]);
    await h.service.handleTurnEnd(h.turn('/goal ship'));

    const cleared = await h.service.clearGoal('user-1', 'convo-1');
    expect(cleared).toMatchObject({ status: 'cleared' });
    await expect(h.service.prepareContinue(h.enqueued[0].envelope, context())).resolves.toEqual({
      status: 'settled',
    });
  });

  it('reads the goal of its owner only', async () => {
    const h = harness([verdict('not_yet')]);
    await h.service.handleTurnEnd(h.turn('/goal ship'));
    await expect(h.service.getGoal('user-1', 'convo-1')).resolves.toMatchObject({
      condition: 'ship',
    });
    await expect(h.service.getGoal('user-2', 'convo-1')).resolves.toBeNull();
    await expect(h.service.clearGoal('user-2', 'convo-1')).resolves.toBeNull();
  });
});

describe('conversation goal service: relaunch delivery', () => {
  it('opens the relaunch turn on the reply it follows', async () => {
    const h = harness([verdict('not_yet', 'tests fail')]);
    await h.service.handleTurnEnd(h.turn('/goal ship'));
    const { envelope } = h.enqueued[0];

    const preparation = await h.service.prepareContinue(envelope, context());
    expect(preparation).toMatchObject({
      status: 'ready',
      input: envelope.input,
      parentMessageId: 'm2',
    });
    if (preparation?.status !== 'ready') {
      throw new Error('expected a ready preparation');
    }
    await preparation.settleOnAdmission?.({
      mode: 'continue',
      status: 'started',
      conversationId: 'convo-1',
    });
    expect(h.goal()).toMatchObject({ pendingRelaunch: null, relaunches: 1 });
  });

  it('waits while the turn runs or an approval card is open, without spending an attempt', async () => {
    const h = harness([verdict('not_yet')]);
    await h.service.handleTurnEnd(h.turn('/goal ship'));

    for (const status of ['running', 'requires_action']) {
      h.setJob({ status });
      const error = await h.service
        .prepareContinue(h.enqueued[0].envelope, context())
        .catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(AgentTriggerExecutionError);
      expect(error).toMatchObject({
        code: 'PARENT_NOT_READY',
        retryable: true,
        deferWithoutAttempt: true,
      });
    }
  });

  it('waits while a background command of the agent runs, or its state cannot be read', async () => {
    const h = harness([verdict('not_yet')]);
    await h.service.handleTurnEnd(h.turn('/goal ship'));

    for (const state of ['running', 'unreadable'] as const) {
      h.setBackground(state);
      await expect(
        h.service.prepareContinue(h.enqueued[0].envelope, context()),
      ).rejects.toMatchObject({
        code: 'BACKGROUND_TOOL_PENDING',
        retryable: true,
        deferWithoutAttempt: true,
      });
    }

    h.setBackground('none');
    await expect(
      h.service.prepareContinue(h.enqueued[0].envelope, context()),
    ).resolves.toMatchObject({ status: 'ready' });
  });

  it('gives way when the person wrote after the reply', async () => {
    const h = harness([verdict('not_yet')]);
    await h.service.handleTurnEnd(h.turn('/goal ship'));
    h.say(true, 'wait, use the other branch');

    await expect(h.service.prepareContinue(h.enqueued[0].envelope, context())).resolves.toEqual({
      status: 'settled',
    });
    expect(h.goal()).toMatchObject({ status: 'active', pendingRelaunch: null });
  });

  it('settles a relaunch from an earlier goal', async () => {
    const h = harness([verdict('not_yet'), verdict('not_yet')]);
    await h.service.handleTurnEnd(h.turn('/goal first'));
    h.tick(1_000);
    await h.service.handleTurnEnd(h.turn('/goal second'));

    await expect(h.service.prepareContinue(h.enqueued[0].envelope, context())).resolves.toEqual({
      status: 'settled',
    });
  });

  it('refuses a malformed payload for good', async () => {
    const h = harness([verdict('not_yet')]);
    await h.service.handleTurnEnd(h.turn('/goal ship'));
    const envelope = {
      ...h.enqueued[0].envelope,
      event: { ...h.enqueued[0].envelope.event, payload: { relaunch: 'x' } },
    };
    await expect(h.service.prepareContinue(envelope, context())).rejects.toMatchObject({
      retryable: false,
    });
  });
});
