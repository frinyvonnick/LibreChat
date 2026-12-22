/**
 * Behaviour bench of `/goal`: the goal service against real Mongo (data-schemas
 * models and methods), the real trigger envelope, continuation resolver and
 * execution host. Only the edges are fakes: the chat route the host posts to
 * runs a scripted agent turn (no model), the evaluator answers from a script,
 * and the generation job store is a map whose status the test sets.
 */
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import {
  createMethods,
  createModels,
  AGENT_TRIGGER_WORKER_CAPABILITY_BACKGROUND_COMPLETION_BATCH_V3,
} from '@librechat/data-schemas';
import type { IConversationGoal } from '@librechat/data-schemas';
import type { AgentContinueTriggerEnvelope } from '../triggers/envelope';
import type { GoalTurnOutcome } from './rules';
import { AgentTriggerExecutionError, createAgentTriggerExecutionHost } from '../triggers/host';
import { BACKGROUND_TOOL_COMPLETION_SOURCE } from '../backgroundCompletionWakeup';
import { createConversationGoalService, GOAL_CONTINUE_SOURCE } from './service';
import { createAgentContinuationResolver } from '../triggers/continuation';
import { prepareAgentTriggerDelivery } from '../triggers/delivery';
import { createAgentTriggerEnvelope } from '../triggers/envelope';

let mongo: MongoMemoryServer;
let methods: ReturnType<typeof createMethods>;

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  createModels(mongoose);
  methods = createMethods(mongoose);
}, 60_000);

afterAll(async () => {
  await mongoose.disconnect();
  await mongo?.stop();
});

beforeEach(async () => {
  await Promise.all(
    ['ConversationGoal', 'Message', 'AgentTriggerDelivery', 'AgentTriggerLaneSequence'].map(
      (name) => mongoose.models[name].deleteMany({}),
    ),
  );
});

const agentId = 'agent_coder';
const conversationId = 'goal-bench';
const toolCall = (name: string) => ({ type: 'tool_call', tool_call: { name, args: '{}' } });
const verdict = (value: string, reason = value) => JSON.stringify({ verdict: value, reason });

interface AgentReply {
  content: unknown[];
  outcome?: GoalTurnOutcome;
  /** The turn stops on an approval card; it ends when `approve` is called. */
  waitsForApproval?: boolean;
}

function bench(options: {
  replies: AgentReply[];
  verdicts: string[];
  maxRelaunches?: number;
  maxTurnsWithoutTool?: number;
}) {
  const userId = new mongoose.Types.ObjectId().toString();
  const appConfig = {
    endpoints: {
      agents: {
        goal: {
          enabled: true,
          evaluator: {
            endpoint: 'Box',
            model: 'qwen',
            maxOutputTokens: 300,
            timeoutMs: 5_000,
            transcriptMaxChars: 8_000,
          },
          maxRelaunches: options.maxRelaunches ?? 10,
          maxDurationMs: 3_600_000,
          maxTurnsWithoutTool: options.maxTurnsWithoutTool ?? 3,
        },
      },
    },
  };
  const replies = [...options.replies];
  const verdicts = [...options.verdicts];
  const evaluations: string[] = [];
  const queue: AgentContinueTriggerEnvelope[] = [];
  const turnTexts: string[] = [];
  const jobs = new Map<string, { status: string }>();
  let sequence = 0;
  let pending: { userText: string; responseMessageId: string; reply: AgentReply } | null = null;

  const service = createConversationGoalService({
    methods,
    enqueue: async (envelope) => {
      queue.push(envelope as AgentContinueTriggerEnvelope);
      return { deliveryKey: `delivery-${queue.length}` };
    },
    getGenerationJob: async (id) => jobs.get(id) ?? null,
    createCompletion: () => async (request) => {
      evaluations.push(request.user);
      const next = verdicts.shift();
      if (next == null) {
        throw new Error('the bench has no verdict left');
      }
      return next;
    },
  });

  const save = async (message: Record<string, unknown>) => {
    sequence += 1;
    await mongoose.models.Message.create({
      conversationId,
      user: userId,
      endpoint: 'agents',
      createdAt: new Date(Date.now() + sequence),
      ...message,
    });
  };

  const endTurn = (userText: string, responseMessageId: string, reply: AgentReply) =>
    service.handleTurnEnd({
      appConfig: appConfig as never,
      userId,
      conversationId,
      agentId,
      userText,
      responseMessageId,
      responseContent: reply.content,
      outcome: reply.outcome ?? 'completed',
    });

  /** What the chat route does for one turn: save the message, run the scripted
   * agent, save its reply, then judge the goal (or pause on a card). */
  const runTurn = async (text: string, parentMessageId: string | null) => {
    const reply = replies.shift();
    if (reply == null) {
      throw new Error('the bench has no agent reply left');
    }
    turnTexts.push(text);
    const userMessageId = `user-${sequence + 1}`;
    await save({
      messageId: userMessageId,
      parentMessageId: parentMessageId ?? '00000000-0000-0000-0000-000000000000',
      isCreatedByUser: true,
      text,
    });
    /** request.js `onStart`: the turn has its conversation and message. */
    await service.handleTurnStart({
      appConfig: appConfig as never,
      userId,
      conversationId,
      agentId,
      userText: text,
    });
    const responseMessageId = `reply-${sequence + 1}`;
    if (reply.waitsForApproval) {
      jobs.set(conversationId, { status: 'requires_action' });
      pending = { userText: text, responseMessageId, reply };
      return responseMessageId;
    }
    await save({
      messageId: responseMessageId,
      parentMessageId: userMessageId,
      isCreatedByUser: false,
      text: '',
      content: reply.content,
    });
    await endTurn(text, responseMessageId, reply);
    return responseMessageId;
  };

  const host = createAgentTriggerExecutionHost({
    getBaseUrl: () => 'http://127.0.0.1:3080',
    mintToken: () => 'signed-token',
    prepareContinue: createAgentContinuationResolver({
      eventActor: async () => undefined,
      internalSources: new Map([[GOAL_CONTINUE_SOURCE, service.prepareContinue]]),
    }),
    fetch: async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as { text: string; parentMessageId: string };
      await runTurn(body.text, body.parentMessageId);
      return new Response(
        JSON.stringify({ status: 'started', conversationId, streamId: conversationId }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    },
  });

  /** The trigger worker: dispatches queued relaunches until none is left or one waits. */
  const drain = async (): Promise<'empty' | 'waiting'> => {
    while (queue.length > 0) {
      try {
        await host.dispatch(queue[0]);
      } catch (error) {
        if (error instanceof AgentTriggerExecutionError && error.deferWithoutAttempt) {
          return 'waiting';
        }
        throw error;
      }
      queue.shift();
    }
    return 'empty';
  };

  return {
    userId,
    queue,
    turnTexts,
    evaluations,
    /** The person sends a message, as through the chat route. */
    say: async (text: string) => {
      const [last] = await methods.getMessages({ user: userId, conversationId }, 'messageId', {
        sort: { createdAt: -1 },
        limit: 1,
      });
      return runTurn(text, last?.messageId ?? null);
    },
    /** The agent's last reply left a command running in the background: its
     * completion delivery waits in the durable queue, as the bash tool leaves it. */
    startBackground: async (taskId: string) => {
      const [reply] = await methods.getMessages(
        { user: userId, conversationId, isCreatedByUser: false },
        'messageId',
        { sort: { createdAt: -1 }, limit: 1 },
      );
      const row = prepareAgentTriggerDelivery(
        createAgentTriggerEnvelope({
          mode: 'continue',
          requestId: taskId,
          deliveryId: taskId,
          receivedAt: Date.now(),
          principal: { id: userId },
          event: {
            id: taskId,
            type: 'background-tool.completion',
            occurredAt: Date.now(),
            source: { id: BACKGROUND_TOOL_COMPLETION_SOURCE, type: 'internal' },
            payload: { taskId, toolCallId: taskId, toolName: 'bash' },
          },
          target: { conversationId, parentMessageId: reply.messageId, agentId },
          input: 'background command finished',
        }),
        {
          orderingKey: taskId,
          requiredWorkerCapability: AGENT_TRIGGER_WORKER_CAPABILITY_BACKGROUND_COMPLETION_BATCH_V3,
        },
      );
      await methods.enqueueAgentTriggerDelivery(row);
      return row.deliveryKey;
    },
    /** The command ends: its wake-up is delivered and opens a turn on the reply. */
    wakeUp: async (deliveryKey: string) => {
      await methods.retireAgentTriggerDelivery({
        deliveryKey,
        sourceId: BACKGROUND_TOOL_COMPLETION_SOURCE,
        settledAt: new Date(),
        reason: 'delivered by the bench',
      });
      const [reply] = await methods.getMessages(
        { user: userId, conversationId, isCreatedByUser: false },
        'messageId',
        { sort: { createdAt: -1 }, limit: 1 },
      );
      return runTurn('background command finished', reply.messageId);
    },
    /** The person accepts the open card: resume.js ends the paused turn. */
    approve: async () => {
      if (pending == null) {
        throw new Error('no card is open');
      }
      const { userText, responseMessageId, reply } = pending;
      pending = null;
      jobs.delete(conversationId);
      const [userMessage] = await methods.getMessages(
        { user: userId, conversationId, isCreatedByUser: true },
        'messageId',
        { sort: { createdAt: -1 }, limit: 1 },
      );
      await save({
        messageId: responseMessageId,
        parentMessageId: userMessage.messageId,
        isCreatedByUser: false,
        text: '',
        content: reply.content,
      });
      await endTurn(userText, responseMessageId, reply);
    },
    drain,
    /** The generation job of the conversation, as the job store reports it. */
    setJobStatus: (status: string | null) => {
      if (status == null) {
        jobs.delete(conversationId);
      } else {
        jobs.set(conversationId, { status });
      }
    },
    clear: () => service.clearGoal(userId, conversationId),
    goal: () =>
      mongoose.models.ConversationGoal.findOne({
        user: userId,
        conversationId,
      }).lean<IConversationGoal>(),
  };
}

describe('/goal behaviour bench', () => {
  it('relaunches the agent until the evaluator finds the goal met', async () => {
    const b = bench({
      replies: [
        { content: [toolCall('bash')] },
        { content: [toolCall('bash')] },
        { content: [toolCall('bash')] },
      ],
      verdicts: [
        verdict('not_yet', '2 tests fail'),
        verdict('not_yet', '1 test fails'),
        verdict('met', 'all green'),
      ],
    });

    await b.say('/goal all tests pass');
    await expect(b.drain()).resolves.toBe('empty');

    expect(b.turnTexts).toHaveLength(3);
    expect(b.turnTexts[1].split('\n')[0]).toBe('↻ Goal — relaunch 1/10: 2 tests fail');
    expect(b.turnTexts[2].split('\n')[0]).toBe('↻ Goal — relaunch 2/10: 1 test fails');
    expect(b.evaluations[0]).toContain('all tests pass');
    expect(await b.goal()).toMatchObject({
      status: 'met',
      relaunches: 2,
      pendingRelaunch: null,
      lastVerdict: { verdict: 'met', reason: 'all green' },
    });
  });

  it('does not relaunch while an approval card is open, and goes on once it is accepted', async () => {
    const b = bench({
      replies: [
        { content: [toolCall('bash')] },
        { content: [toolCall('open_folder')], waitsForApproval: true },
        { content: [toolCall('bash')] },
      ],
      verdicts: [verdict('not_yet'), verdict('not_yet'), verdict('met')],
    });

    await b.say('/goal ship the fix');
    await b.drain();

    expect(b.turnTexts).toHaveLength(2);
    expect(b.queue).toHaveLength(0);
    expect(b.evaluations).toHaveLength(1);
    expect(await b.goal()).toMatchObject({
      status: 'active',
      relaunches: 1,
      pendingRelaunch: null,
    });

    await b.approve();
    await expect(b.drain()).resolves.toBe('empty');

    expect(b.turnTexts).toHaveLength(3);
    expect(await b.goal()).toMatchObject({ status: 'met', relaunches: 2 });
  });

  it('holds a queued relaunch while the conversation waits on a card', async () => {
    const b = bench({
      replies: [{ content: [toolCall('bash')] }, { content: [toolCall('bash')] }],
      verdicts: [verdict('not_yet'), verdict('met')],
    });
    await b.say('/goal ship the fix');
    expect(b.queue).toHaveLength(1);

    b.setJobStatus('requires_action');
    await expect(b.drain()).resolves.toBe('waiting');
    expect(b.turnTexts).toHaveLength(1);

    b.setJobStatus(null);
    await expect(b.drain()).resolves.toBe('empty');
    expect(b.turnTexts).toHaveLength(2);
    expect(await b.goal()).toMatchObject({ status: 'met' });
  });

  it('does not relaunch while a background command of the agent runs; its wake-up judges the goal', async () => {
    const b = bench({
      replies: [{ content: [toolCall('bash')] }, { content: [toolCall('bash')] }],
      verdicts: [verdict('not_yet', 'the tests still run'), verdict('met', 'all green')],
    });
    await b.say('/goal all tests pass');
    const deliveryKey = await b.startBackground('task-tests');
    expect(b.queue).toHaveLength(1);

    await expect(b.drain()).resolves.toBe('waiting');
    expect(b.turnTexts).toHaveLength(1);

    await b.wakeUp(deliveryKey);
    await expect(b.drain()).resolves.toBe('empty');

    expect(b.turnTexts).toEqual(['/goal all tests pass', 'background command finished']);
    expect(await b.goal()).toMatchObject({ status: 'met', pendingRelaunch: null });
  });

  it('records the goal as soon as its turn starts, then judges it when the turn ends', async () => {
    const b = bench({
      replies: [
        { content: [toolCall('bash')], waitsForApproval: true },
        { content: [toolCall('bash')] },
      ],
      verdicts: [verdict('not_yet', 'tests fail'), verdict('met', 'all green')],
    });

    await b.say('/goal all tests pass');

    const started = await b.goal();
    expect(started).toMatchObject({ condition: 'all tests pass', status: 'active', relaunches: 0 });
    expect(b.evaluations).toHaveLength(0);

    await b.approve();
    expect(await b.goal()).toMatchObject({
      status: 'active',
      relaunches: 1,
      startedAt: started?.startedAt,
      lastVerdict: { verdict: 'not_yet', reason: 'tests fail' },
    });
    await expect(b.drain()).resolves.toBe('empty');
    expect(await b.goal()).toMatchObject({ status: 'met' });
  });

  it('keeps a goal cleared during its first turn cleared when that turn ends', async () => {
    const b = bench({
      replies: [{ content: [toolCall('bash')], waitsForApproval: true }],
      verdicts: [],
    });
    await b.say('/goal all tests pass');
    await b.clear();

    await b.approve();

    expect(await b.goal()).toMatchObject({ status: 'cleared', pendingRelaunch: null });
    expect(b.queue).toHaveLength(0);
    expect(b.evaluations).toHaveLength(0);
  });

  it('stops when the relaunch budget is used up', async () => {
    const b = bench({
      replies: [
        { content: [toolCall('bash')] },
        { content: [toolCall('bash')] },
        { content: [toolCall('bash')] },
      ],
      verdicts: [verdict('not_yet'), verdict('not_yet')],
      maxRelaunches: 2,
    });

    await b.say('/goal never done');
    await expect(b.drain()).resolves.toBe('empty');

    expect(b.turnTexts).toHaveLength(3);
    expect(b.evaluations).toHaveLength(2);
    expect(await b.goal()).toMatchObject({
      status: 'budget_exhausted',
      relaunches: 2,
      lastVerdict: { verdict: 'budget_exhausted' },
    });
  });

  it('pauses after turns that call no tool', async () => {
    const b = bench({
      replies: [{ content: [] }, { content: [{ type: 'text', text: 'I think it is fine.' }] }],
      verdicts: [verdict('not_yet')],
      maxTurnsWithoutTool: 2,
    });

    await b.say('/goal all tests pass');
    await expect(b.drain()).resolves.toBe('empty');

    expect(b.turnTexts).toHaveLength(2);
    expect(b.evaluations).toHaveLength(1);
    expect(await b.goal()).toMatchObject({ status: 'paused', turnsWithoutTool: 2 });
  });

  it('drops the queued relaunch once the person clears the goal', async () => {
    const b = bench({
      replies: [{ content: [toolCall('bash')] }],
      verdicts: [verdict('not_yet')],
    });

    await b.say('/goal all tests pass');
    expect(b.queue).toHaveLength(1);
    await b.clear();
    await expect(b.drain()).resolves.toBe('empty');

    expect(b.turnTexts).toHaveLength(1);
    expect(await b.goal()).toMatchObject({ status: 'cleared', pendingRelaunch: null });
  });
});
