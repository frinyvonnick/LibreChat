/**
 * Fork (snotra): behaviour bench of the shutdown resume against real Mongo (data-schemas
 * models and methods), the real durable trigger service, generation job manager, envelope,
 * continuation resolver and execution host. Only the edges are fakes: the chat route the host
 * posts to runs a scripted agent turn (no model), and the `/goal` evaluator answers from a script.
 */
import http from 'http';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { createMethods, createModels } from '@librechat/data-schemas';
import { SHUTDOWN_INTERRUPTED_TOOL_OUTPUT, SHUTDOWN_RESUME_INPUT } from 'librechat-data-provider';
import type { AgentTriggerDeliveryPersistence } from '../triggers/service';
import type { AgentContinueTriggerEnvelope } from '../triggers/envelope';
import {
  createShutdownResumeDeposit,
  registerShutdownResumeDeposit,
  SHUTDOWN_RESUME_AFTER_EXIT_MARGIN_MS,
  SHUTDOWN_RESUME_SOURCE,
} from './deposit';
import {
  __resetShutdownStateForTests,
  registerShutdownTask,
  setupGracefulShutdown,
} from '../../app/shutdown';
import { createConversationGoalService, GOAL_CONTINUE_SOURCE } from '../goal/service';
import { createAgentContinuationResolver } from '../triggers/continuation';
import { buildToolApprovalPayload } from '../hitl/__fixtures__/approval';
import { createAgentTriggerExecutionHost } from '../triggers/host';
import { createChatFinalization } from '../../stream/chatFinalization';
import { createAgentTriggerService } from '../triggers/service';
import { createShutdownResumeAdapter } from './adapter';
import { buildPendingAction } from '../hitl/policy';

jest.mock('@librechat/data-schemas', () => {
  const actual = jest.requireActual('@librechat/data-schemas');
  return {
    ...actual,
    logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() },
  };
});

let mongo: MongoMemoryServer;
let methods: ReturnType<typeof createMethods> & AgentTriggerDeliveryPersistence;

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  createModels(mongoose);
  methods = createMethods(mongoose) as ReturnType<typeof createMethods> &
    AgentTriggerDeliveryPersistence;
  await mongoose.models.Agent.create({
    id: agentId,
    name: 'Coder',
    provider: 'openAI',
    model: 'gpt-test',
    author: new mongoose.Types.ObjectId(),
  });
}, 60_000);

afterAll(async () => {
  await mongoose.disconnect();
  await mongo?.stop();
});

const address = { address: '127.0.0.1', family: 'IPv4' as const, port: 3080 };
const setting = { enabled: true, maxAgeMs: 1_800_000, maxConsecutive: 1 };
const agentId = 'agent_coder';
const flush = () => new Promise((resolve) => setImmediate(resolve));
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const deliveries = () =>
  mongoose.models.AgentTriggerDelivery.find({}).lean<
    Array<{
      status: string;
      deliveryKey: string;
      availableAt: Date;
      envelope: AgentContinueTriggerEnvelope;
    }>
  >();

let exitSpy: jest.SpyInstance;
let releaseGrace: () => void = () => undefined;

/** SIGTERM through the real graceful shutdown, which runs every task registered so far. */
async function signalShutdown() {
  const server = http.createServer();
  Object.defineProperty(server, 'listening', { value: true, configurable: true });
  jest.spyOn(server, 'close').mockImplementation((callback?: (error?: Error) => void) => {
    callback?.();
    return server;
  });
  setupGracefulShutdown(server);
  for (const listener of process.listeners('SIGTERM') as NodeJS.SignalsListener[]) {
    listener('SIGTERM');
  }
  await flush();
}

/** SIGTERM; the shutdown then holds in the generation grace, before the queue engine stops. */
async function signalAndHoldInGrace() {
  registerShutdownTask(
    'generation job manager grace',
    () => new Promise<void>((resolve) => (releaseGrace = resolve)),
    { phase: 'pre-drain', priority: 200 },
  );
  await signalShutdown();
}

/** Resolves once the graceful shutdown has run its last task and exited. */
async function shutdownExited() {
  for (let tries = 0; tries < 500 && exitSpy.mock.calls.length === 0; tries += 1) {
    await wait(10);
  }
  expect(exitSpy).toHaveBeenCalledWith(0);
}

async function generationJobs() {
  const { GenerationJobManager } = await import('../../stream/GenerationJobManager');
  const { InMemoryJobStore } = await import('../../stream/implementations/InMemoryJobStore');
  const { InMemoryEventTransport } = await import(
    '../../stream/implementations/InMemoryEventTransport'
  );
  const jobStore = new InMemoryJobStore();
  GenerationJobManager.configure({
    jobStore,
    eventTransport: new InMemoryEventTransport(),
    isRedis: false,
    cleanupOnComplete: false,
  });
  GenerationJobManager.initialize();
  return { manager: GenerationJobManager, jobStore };
}

/** The approval card as `request.js` shows it at the HITL pause, through `approvals.pause`. */
async function showApprovalCard(
  manager: Awaited<ReturnType<typeof generationJobs>>['manager'],
  conversationId: string,
  responseMessageId: string,
) {
  const payload = buildToolApprovalPayload([
    { name: 'bash', arguments: { command: 'rm -rf build' }, tool_call_id: 'call_rm' },
  ]);
  const action = buildPendingAction(payload, {
    streamId: conversationId,
    conversationId,
    runId: `run-${conversationId}`,
    responseMessageId,
  });
  expect(await manager.approvals.pause(conversationId, action)).toBe(true);
}

let sequence = 0;
async function save(userId: string, conversationId: string, message: Record<string, unknown>) {
  sequence += 1;
  await mongoose.models.Message.create({
    conversationId,
    user: userId,
    endpoint: 'agents',
    createdAt: new Date(Date.now() + sequence),
    ...message,
  });
}

beforeEach(async () => {
  jest.spyOn(console, 'log').mockImplementation();
  __resetShutdownStateForTests();
  exitSpy = jest.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
  for (const signal of ['SIGTERM', 'SIGINT', 'SIGQUIT', 'SIGHUP'] as const) {
    process.removeAllListeners(signal);
  }
  await Promise.all(
    ['ConversationGoal', 'Message', 'AgentTriggerDelivery', 'AgentTriggerLaneSequence'].map(
      (name) => mongoose.models[name].deleteMany({}),
    ),
  );
});

afterEach(async () => {
  releaseGrace();
  await flush();
  for (const signal of ['SIGTERM', 'SIGINT', 'SIGQUIT', 'SIGHUP'] as const) {
    process.removeAllListeners(signal);
  }
  exitSpy.mockRestore();
  __resetShutdownStateForTests();
});

describe('a shutdown in the middle of replies', () => {
  it('queues one resume per cut generation, once, and the stopping instance claims none', async () => {
    const userId = new mongoose.Types.ObjectId().toString();
    const { manager } = await generationJobs();
    for (const conversationId of ['conversation-a', 'conversation-b']) {
      await manager.createJob(conversationId, userId, conversationId, {
        initialMetadata: {
          agent_id: agentId,
          responseMessageId: `reply-${conversationId}`,
          userMessage: { messageId: `user-${conversationId}` },
        },
      });
    }
    await manager.createJob('conversation-c', userId, 'conversation-c', {
      initialMetadata: {
        agent_id: agentId,
        responseMessageId: 'reply-conversation-c',
        userMessage: { messageId: 'user-conversation-c' },
      },
    });
    await showApprovalCard(manager, 'conversation-c', 'reply-conversation-c');
    const claims = jest.spyOn(methods, 'claimNextAgentTriggerDelivery');
    const service = createAgentTriggerService({
      methods,
      deliveryOptions: { tickMs: 5 },
      shutdownAdmittedSources: new Set([GOAL_CONTINUE_SOURCE, SHUTDOWN_RESUME_SOURCE]),
    });
    await service.initialize({ address });
    await signalAndHoldInGrace();
    claims.mockClear();
    const deposit = createShutdownResumeDeposit({
      getConfig: () => setting,
      listOwnedActiveJobs: () => manager.listOwnedActiveJobs(),
      enqueue: (envelope, options) => service.enqueue(envelope, options),
    });

    await deposit();
    await deposit();
    await wait(50);

    const queued = await deliveries();
    expect(queued).toHaveLength(3);
    expect(queued.every((delivery) => delivery.status === 'pending')).toBe(true);
    expect(queued.map((delivery) => delivery.envelope.event.source.id)).toEqual([
      SHUTDOWN_RESUME_SOURCE,
      SHUTDOWN_RESUME_SOURCE,
      SHUTDOWN_RESUME_SOURCE,
    ]);
    expect(queued.map((delivery) => delivery.envelope.input)).toEqual([
      SHUTDOWN_RESUME_INPUT,
      SHUTDOWN_RESUME_INPUT,
      SHUTDOWN_RESUME_INPUT,
    ]);
    expect(queued.map((delivery) => delivery.envelope.target.conversationId).sort()).toEqual([
      'conversation-a',
      'conversation-b',
      'conversation-c',
    ]);
    expect(claims).not.toHaveBeenCalled();
    releaseGrace();
    await service.stop();
    await manager.destroy();
  });

  it('queues the relaunch of a /goal turn that ends during the grace; the goal stays active', async () => {
    const userId = new mongoose.Types.ObjectId().toString();
    const conversationId = 'goal-during-grace';
    const service = createAgentTriggerService({
      methods,
      deliveryOptions: { tickMs: 60_000 },
      shutdownAdmittedSources: new Set([GOAL_CONTINUE_SOURCE, SHUTDOWN_RESUME_SOURCE]),
    });
    await service.initialize({ address });
    const goals = createConversationGoalService({
      methods,
      enqueue: (envelope, options) => service.enqueue(envelope, options),
      getGenerationJob: async () => null,
      createCompletion: () => async () =>
        JSON.stringify({ verdict: 'not_yet', reason: 'tests still fail' }),
    });
    const appConfig = {
      config: {
        snotra: {
          goal: {
            enabled: true,
            evaluator: { endpoint: 'Box', model: 'qwen', maxOutputTokens: 300, timeoutMs: 5_000 },
            maxRelaunches: 10,
            maxDurationMs: 3_600_000,
            maxTurnsWithoutTool: 3,
          },
        },
      },
    };
    await save(userId, conversationId, {
      messageId: 'user-1',
      parentMessageId: '00000000-0000-0000-0000-000000000000',
      isCreatedByUser: true,
      text: '/goal tests pass',
    });
    await save(userId, conversationId, {
      messageId: 'reply-1',
      parentMessageId: 'user-1',
      isCreatedByUser: false,
      text: '',
      content: [
        { type: 'tool_call', tool_call: { id: 'c', name: 'bash', args: '{}', output: 'x' } },
      ],
    });
    await signalAndHoldInGrace();

    const goal = await goals.handleTurnEnd({
      appConfig: appConfig as never,
      userId,
      conversationId,
      agentId,
      userText: '/goal tests pass',
      responseMessageId: 'reply-1',
      responseContent: [{ type: 'tool_call', tool_call: { name: 'bash' } }],
      outcome: 'completed',
    });

    expect(goal).toMatchObject({ status: 'active', pendingRelaunch: 1 });
    const queued = await deliveries();
    expect(queued.map((delivery) => delivery.envelope.event.source.id)).toEqual([
      GOAL_CONTINUE_SOURCE,
    ]);
    releaseGrace();
    await service.stop();
  });
});

describe('the next instance delivering a queued resume', () => {
  /** The queue worker of the next instance: real host, resolver and adapter; the chat route
   * runs a scripted agent turn that saves its messages and judges the goal. */
  function nextInstance(
    userId: string,
    conversationId: string,
    onTurnEnd: (text: string) => Promise<void>,
  ) {
    const turns: Array<{ text: string; parentMessageId: string }> = [];
    const prepare = createShutdownResumeAdapter({
      methods,
      getGenerationJob: async () => null,
      getConfig: () => setting,
    });
    const host = createAgentTriggerExecutionHost({
      getBaseUrl: () => 'http://127.0.0.1:3080',
      mintToken: () => 'signed-token',
      prepareContinue: createAgentContinuationResolver({
        eventActor: async () => undefined,
        internalSources: new Map([[SHUTDOWN_RESUME_SOURCE, prepare]]),
      }),
      fetch: async (_url, init) => {
        const body = JSON.parse(String(init?.body)) as { text: string; parentMessageId: string };
        turns.push(body);
        await save(userId, conversationId, {
          messageId: `resume-user-${turns.length}`,
          parentMessageId: body.parentMessageId,
          isCreatedByUser: true,
          text: body.text,
        });
        await save(userId, conversationId, {
          messageId: `resume-reply-${turns.length}`,
          parentMessageId: `resume-user-${turns.length}`,
          isCreatedByUser: false,
          text: '',
          content: [
            { type: 'tool_call', tool_call: { id: 'r', name: 'bash', args: '{}', output: 'ok' } },
          ],
        });
        await onTurnEnd(body.text);
        return new Response(
          JSON.stringify({ status: 'started', conversationId, streamId: conversationId }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
    });
    return { host, turns };
  }

  it('opens one resume turn on the cut reply, with the cut tool output, and the /goal goes on', async () => {
    const userId = new mongoose.Types.ObjectId().toString();
    const conversationId = 'resume-bench';
    const relaunches: AgentContinueTriggerEnvelope[] = [];
    const goals = createConversationGoalService({
      methods,
      enqueue: async (envelope) => {
        relaunches.push(envelope as AgentContinueTriggerEnvelope);
        return { deliveryKey: `relaunch-${relaunches.length}` };
      },
      getGenerationJob: async () => null,
      createCompletion: () => async () =>
        JSON.stringify({ verdict: 'not_yet', reason: 'the essay is not finished' }),
    });
    const appConfig = {
      config: {
        snotra: {
          goal: {
            enabled: true,
            evaluator: { endpoint: 'Box', model: 'qwen', maxOutputTokens: 300, timeoutMs: 5_000 },
            maxRelaunches: 10,
            maxDurationMs: 3_600_000,
            maxTurnsWithoutTool: 3,
          },
        },
      },
    };
    const endTurn = (
      userText: string,
      responseMessageId: string,
      outcome: 'completed' | 'aborted',
    ) =>
      goals.handleTurnEnd({
        appConfig: appConfig as never,
        userId,
        conversationId,
        agentId,
        userText,
        responseMessageId,
        responseContent: [{ type: 'tool_call', tool_call: { name: 'bash' } }],
        outcome,
      });

    /** The cut turn: a `/goal` turn whose reply was stopped by the shutdown in a tool call. */
    await save(userId, conversationId, {
      messageId: 'user-1',
      parentMessageId: '00000000-0000-0000-0000-000000000000',
      isCreatedByUser: true,
      text: '/goal write the essay',
    });
    await goals.handleTurnStart({
      appConfig: appConfig as never,
      userId,
      conversationId,
      agentId,
      userText: '/goal write the essay',
    });
    await save(userId, conversationId, {
      messageId: 'reply-1',
      parentMessageId: 'user-1',
      isCreatedByUser: false,
      text: '',
      unfinished: true,
      content: [
        { type: 'text', text: 'Writing the essay.' },
        { type: 'tool_call', tool_call: { id: 'cut', name: 'bash', args: '{"command":"build"}' } },
      ],
    });
    await expect(endTurn('/goal write the essay', 'reply-1', 'aborted')).resolves.toMatchObject({
      status: 'paused',
    });

    const { manager } = await generationJobs();
    await manager.createJob(conversationId, userId, conversationId, {
      initialMetadata: {
        agent_id: agentId,
        responseMessageId: 'reply-1',
        userMessage: { messageId: 'user-1' },
      },
    });
    const service = createAgentTriggerService({
      methods,
      deliveryOptions: { tickMs: 60_000 },
      shutdownAdmittedSources: new Set([GOAL_CONTINUE_SOURCE, SHUTDOWN_RESUME_SOURCE]),
    });
    await service.initialize({ address });
    await signalAndHoldInGrace();
    await createShutdownResumeDeposit({
      getConfig: () => setting,
      listOwnedActiveJobs: () => manager.listOwnedActiveJobs(),
      enqueue: (envelope, options) => service.enqueue(envelope, options),
    })();
    releaseGrace();
    await service.stop();
    await manager.destroy();
    const [queued] = await deliveries();
    /** The next instance is already up during a rolling update: it cannot take the resume
     * while the cut generation may still run on the stopping instance, until its forced exit. */
    const forcedExitAt = Date.now() + 60_000;
    const early = await methods.claimNextAgentTriggerDelivery({
      workerId: 'instance-new',
      claimToken: 'instance-new-token',
      now: new Date(forcedExitAt),
      leaseUntil: new Date(forcedExitAt + 60_000),
    });
    expect(early).toBeNull();

    const { host, turns } = nextInstance(userId, conversationId, async (text) => {
      await endTurn(text, `resume-reply-${turns.length}`, 'completed');
    });
    await host.dispatch(queued.envelope);
    /** The same delivery reaching another instance, or replayed. */
    await host.dispatch(queued.envelope);

    expect(turns).toHaveLength(1);
    expect(turns[0]).toMatchObject({ text: SHUTDOWN_RESUME_INPUT, parentMessageId: 'reply-1' });
    const cut = await mongoose.models.Message.findOne({ messageId: 'reply-1' }).lean<{
      content: Array<{ tool_call?: { output?: string } }>;
    }>();
    expect(cut?.content[1].tool_call?.output).toBe(SHUTDOWN_INTERRUPTED_TOOL_OUTPUT);
    const goal = await methods.getConversationGoal(userId, conversationId);
    expect(goal).toMatchObject({ status: 'active', pendingRelaunch: 1 });
    expect(relaunches).toHaveLength(1);
  });

  it('resumes a reply paused on an approval card without approving the waiting call', async () => {
    const userId = new mongoose.Types.ObjectId().toString();
    const conversationId = 'approval-card';
    await save(userId, conversationId, {
      messageId: 'user-1',
      parentMessageId: '00000000-0000-0000-0000-000000000000',
      isCreatedByUser: true,
      text: 'Clean the build folder',
    });
    /** The reply as `request.js` persists it at the HITL pause: the response in progress,
     * `unfinished`, whose last call waits for the approval card and has no output. */
    await save(userId, conversationId, {
      messageId: 'reply-1',
      parentMessageId: 'user-1',
      isCreatedByUser: false,
      sender: 'Coder',
      model: 'gpt-test',
      text: '',
      unfinished: true,
      content: [
        { type: 'text', text: 'I will remove the build folder.' },
        {
          type: 'tool_call',
          tool_call: {
            id: 'call_rm',
            name: 'bash',
            args: '{"command":"rm -rf build"}',
            type: 'tool_call',
            progress: 0.1,
          },
        },
      ],
    });
    const { manager } = await generationJobs();
    await manager.createJob(conversationId, userId, conversationId, {
      initialMetadata: {
        agent_id: agentId,
        responseMessageId: 'reply-1',
        userMessage: { messageId: 'user-1' },
      },
    });
    await showApprovalCard(manager, conversationId, 'reply-1');
    const service = createAgentTriggerService({
      methods,
      deliveryOptions: { tickMs: 60_000 },
      shutdownAdmittedSources: new Set([SHUTDOWN_RESUME_SOURCE]),
    });
    await service.initialize({ address });
    await signalAndHoldInGrace();
    await createShutdownResumeDeposit({
      getConfig: () => setting,
      listOwnedActiveJobs: () => manager.listOwnedActiveJobs(),
      enqueue: (envelope, options) => service.enqueue(envelope, options),
    })();
    releaseGrace();
    await service.stop();
    await manager.destroy();
    const [queued] = await deliveries();

    const { host, turns } = nextInstance(userId, conversationId, async () => undefined);
    await host.dispatch(queued.envelope);

    expect(turns).toHaveLength(1);
    expect(turns[0]).toMatchObject({ text: SHUTDOWN_RESUME_INPUT, parentMessageId: 'reply-1' });
    const cut = await mongoose.models.Message.findOne({ messageId: 'reply-1' }).lean<{
      content: Array<{ tool_call?: { output?: string } }>;
    }>();
    expect(cut?.content[1].tool_call?.output).toBe(SHUTDOWN_INTERRUPTED_TOOL_OUTPUT);
    expect(SHUTDOWN_INTERRUPTED_TOOL_OUTPUT).toContain('the approval was not given');
    /** Nothing else was queued: no approval, no execution of the waiting call. */
    expect(await deliveries()).toHaveLength(1);
  });

  it('resumes the reply the real shutdown cut and saved, as soon as the stopping instance is done', async () => {
    const userId = new mongoose.Types.ObjectId().toString();
    const conversationId = 'real-cut';
    await save(userId, conversationId, {
      messageId: 'user-1',
      parentMessageId: '00000000-0000-0000-0000-000000000000',
      isCreatedByUser: true,
      text: 'Fix the build',
    });
    const { manager } = await generationJobs();
    const job = await manager.createJob(conversationId, userId, conversationId, {
      initialMetadata: {
        agent_id: agentId,
        responseMessageId: 'reply-1',
        userMessage: { messageId: 'user-1' },
      },
    });
    const { signal } = job.abortController;
    const finalization = createChatFinalization({
      jobs: manager,
      streamId: conversationId,
      createdAt: job.createdAt,
      provider: job.metadata.providerExecutionId,
      signal,
      failure: {
        req: {},
        read: () => ({ content: [], turn: {} }),
        save: async () => undefined,
        settle: async () => undefined,
      },
    });
    await finalization.begin();
    /** The generation streams until the shutdown stops it, then saves its reply the way
     * `request.js` does: claimed through the finalization, `unfinished` when it was aborted. */
    const generation = (async () => {
      await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }));
      const response = {
        text: '',
        content: [
          { type: 'text', text: 'Running the build.' },
          {
            type: 'tool_call',
            tool_call: { id: 'cut', name: 'bash', args: '{"command":"build"}' },
          },
        ],
      };
      await finalization.claim(response);
      await save(userId, conversationId, {
        messageId: 'reply-1',
        parentMessageId: 'user-1',
        isCreatedByUser: false,
        ...response,
        unfinished: signal.aborted,
      });
      await finalization.drain();
    })();
    const service = createAgentTriggerService({
      methods,
      deliveryOptions: { tickMs: 60_000 },
      shutdownAdmittedSources: new Set([SHUTDOWN_RESUME_SOURCE]),
    });
    await service.initialize({ address });
    /** The shutdown tasks as `api/server/index.js` registers them. */
    registerShutdownResumeDeposit({
      getConfig: () => setting,
      listOwnedActiveJobs: () => manager.listOwnedActiveJobs(),
      enqueue: (envelope, options) => service.enqueue(envelope, options),
      expedite: methods.expediteAgentTriggerDeliveries,
      ownedJobsDrained: () => manager.ownedJobsDrainedAtShutdown,
    });
    registerShutdownTask('generation job manager prepare', () => manager.prepareForShutdown(), {
      phase: 'pre-drain',
      priority: 100,
    });
    registerShutdownTask(
      'generation job manager',
      () => manager.destroy({ settlementBudgetMs: 5_000 }),
      { priority: 100 },
    );

    await signalShutdown();
    await shutdownExited();
    await generation;

    const [queued] = await deliveries();
    /** Claimable now, without waiting for the forced exit of an instance already gone. */
    expect(new Date(queued.availableAt).getTime()).toBeLessThanOrEqual(Date.now());
    const { host, turns } = nextInstance(userId, conversationId, async () => undefined);
    await host.dispatch(queued.envelope);

    expect(turns).toHaveLength(1);
    expect(turns[0]).toMatchObject({ text: SHUTDOWN_RESUME_INPUT, parentMessageId: 'reply-1' });
    const cut = await mongoose.models.Message.findOne({ messageId: 'reply-1' }).lean<{
      unfinished?: boolean;
      content: Array<{ tool_call?: { output?: string } }>;
    }>();
    expect(cut?.unfinished).toBe(true);
    expect(cut?.content[1].tool_call?.output).toBe(SHUTDOWN_INTERRUPTED_TOOL_OUTPUT);
  });

  it('holds the resume until after the forced exit when a cut generation did not drain', async () => {
    const userId = new mongoose.Types.ObjectId().toString();
    const conversationId = 'unsettled-cut';
    const { manager } = await generationJobs();
    const job = await manager.createJob(conversationId, userId, conversationId, {
      initialMetadata: {
        agent_id: agentId,
        responseMessageId: 'reply-1',
        userMessage: { messageId: 'user-1' },
      },
    });
    /** A generation that ignores the abort: it may still write until the process exits. */
    await createChatFinalization({
      jobs: manager,
      streamId: conversationId,
      createdAt: job.createdAt,
      provider: job.metadata.providerExecutionId,
      signal: job.abortController.signal,
      failure: {
        req: {},
        read: () => ({ content: [], turn: {} }),
        save: async () => undefined,
        settle: async () => undefined,
      },
    }).begin();
    const service = createAgentTriggerService({
      methods,
      deliveryOptions: { tickMs: 60_000 },
      shutdownAdmittedSources: new Set([SHUTDOWN_RESUME_SOURCE]),
    });
    await service.initialize({ address });
    registerShutdownResumeDeposit({
      getConfig: () => setting,
      listOwnedActiveJobs: () => manager.listOwnedActiveJobs(),
      enqueue: (envelope, options) => service.enqueue(envelope, options),
      expedite: methods.expediteAgentTriggerDeliveries,
      ownedJobsDrained: () => manager.ownedJobsDrainedAtShutdown,
    });
    registerShutdownTask('generation job manager prepare', () => manager.prepareForShutdown(), {
      phase: 'pre-drain',
      priority: 100,
    });
    registerShutdownTask(
      'generation job manager',
      () => manager.destroy({ settlementBudgetMs: 50 }),
      { priority: 100 },
    );
    const signalAt = Date.now();

    await signalShutdown();
    await shutdownExited();

    const [queued] = await deliveries();
    expect(new Date(queued.availableAt).getTime()).toBeGreaterThan(
      signalAt + SHUTDOWN_RESUME_AFTER_EXIT_MARGIN_MS,
    );
  });

  it('holds the resume until after the forced exit when a generation was cut in its initialization', async () => {
    const userId = new mongoose.Types.ObjectId().toString();
    const conversationId = 'initializing-cut';
    const { manager } = await generationJobs();
    /** Created, but its provider never started: it opens no provider execution, and could
     * still write an error turn through its finalization after the teardown. */
    await manager.createJob(conversationId, userId, conversationId, {
      initialMetadata: {
        agent_id: agentId,
        responseMessageId: 'reply-1',
        userMessage: { messageId: 'user-1' },
      },
    });
    const service = createAgentTriggerService({
      methods,
      deliveryOptions: { tickMs: 60_000 },
      shutdownAdmittedSources: new Set([SHUTDOWN_RESUME_SOURCE]),
    });
    await service.initialize({ address });
    registerShutdownResumeDeposit({
      getConfig: () => setting,
      listOwnedActiveJobs: () => manager.listOwnedActiveJobs(),
      enqueue: (envelope, options) => service.enqueue(envelope, options),
      expedite: methods.expediteAgentTriggerDeliveries,
      ownedJobsDrained: () => manager.ownedJobsDrainedAtShutdown,
    });
    registerShutdownTask('generation job manager prepare', () => manager.prepareForShutdown(), {
      phase: 'pre-drain',
      priority: 100,
    });
    registerShutdownTask(
      'generation job manager',
      () => manager.destroy({ settlementBudgetMs: 5_000 }),
      { priority: 100 },
    );
    const signalAt = Date.now();

    await signalShutdown();
    await shutdownExited();

    const [queued] = await deliveries();
    expect(new Date(queued.availableAt).getTime()).toBeGreaterThan(
      signalAt + SHUTDOWN_RESUME_AFTER_EXIT_MARGIN_MS,
    );
  });

  it('lets a single instance claim a queued resume', async () => {
    const userId = new mongoose.Types.ObjectId().toString();
    const service = createAgentTriggerService({ methods, deliveryOptions: { tickMs: 60_000 } });
    await service.initialize({ address });
    await createShutdownResumeDeposit({
      getConfig: () => setting,
      listOwnedActiveJobs: async () => [
        {
          streamId: 'one-claim',
          userId,
          conversationId: 'one-claim',
          createdAt: 1_000,
          status: 'running',
          agent_id: agentId,
          responseMessageId: 'reply-1',
          userMessage: { messageId: 'user-1' },
        },
      ],
      enqueue: (envelope, options) => service.enqueue(envelope, options),
    })();
    await service.stop();

    const now = new Date(Date.now() + SHUTDOWN_RESUME_AFTER_EXIT_MARGIN_MS + 1_000);
    const claim = (workerId: string) =>
      methods.claimNextAgentTriggerDelivery({
        workerId,
        claimToken: `${workerId}-token`,
        now,
        leaseUntil: new Date(now.getTime() + 60_000),
      });
    const [first, second] = await Promise.all([claim('instance-old'), claim('instance-new')]);

    expect([first, second].filter((delivery) => delivery != null)).toHaveLength(1);
  });
});
