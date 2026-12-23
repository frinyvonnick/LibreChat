/**
 * Fork (snotra): after the shutdown grace and before any generation is stopped, each generation
 * this process still owns is queued as a `shutdown-resume` continue delivery.
 */
import http from 'http';
import { logger } from '@librechat/data-schemas';
import { SHUTDOWN_RESUME_INPUT } from 'librechat-data-provider';
import type { AgentContinueTriggerEnvelope } from '../triggers/envelope';
import type { ShutdownResumeOwnedJob } from './deposit';
import {
  createShutdownResumeDeposit,
  registerShutdownResumeDeposit,
  SHUTDOWN_RESUME_AFTER_EXIT_MARGIN_MS,
  SHUTDOWN_RESUME_DEPOSIT_RESERVE_MS,
  SHUTDOWN_RESUME_SOURCE,
} from './deposit';
import {
  __resetShutdownStateForTests,
  registerShutdownTask,
  setupGracefulShutdown,
} from '../../app/shutdown';

jest.mock('@librechat/data-schemas', () => {
  const actual = jest.requireActual('@librechat/data-schemas');
  return {
    ...actual,
    logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() },
  };
});

const CUT_AT = Date.parse('2026-12-23T10:00:00.000Z');
const config = { enabled: true, maxAgeMs: 1_800_000, maxConsecutive: 1 };

const job = (overrides: Partial<ShutdownResumeOwnedJob> = {}): ShutdownResumeOwnedJob => ({
  streamId: 'conversation-1',
  userId: '507f1f77bcf86cd799439011',
  conversationId: 'conversation-1',
  createdAt: 1_000,
  status: 'running',
  agent_id: 'agent_coder',
  responseMessageId: 'reply-1',
  userMessage: { messageId: 'user-1' },
  ...overrides,
});

function deposit(jobs: ShutdownResumeOwnedJob[], overrides: { getConfig?: () => unknown } = {}) {
  const queued: AgentContinueTriggerEnvelope[] = [];
  const listOwnedActiveJobs = jest.fn(async () => jobs);
  const enqueue = jest.fn(async (envelope: unknown) => {
    queued.push(envelope as AgentContinueTriggerEnvelope);
    return { deliveryKey: `key-${queued.length}` };
  });
  const run = createShutdownResumeDeposit({
    getConfig: (overrides.getConfig ?? (() => config)) as never,
    listOwnedActiveJobs,
    enqueue,
    now: () => CUT_AT,
  });
  return { run, queued, listOwnedActiveJobs, enqueue };
}

describe('queuing a resume for each generation cut by the shutdown', () => {
  beforeEach(() => jest.clearAllMocks());

  it('queues one continue delivery per owned generation, running or paused on a card', async () => {
    const { run, queued } = deposit([
      job(),
      job({ streamId: 'conversation-2', conversationId: 'conversation-2', createdAt: 2_000 }),
      job({
        streamId: 'conversation-3',
        conversationId: 'conversation-3',
        createdAt: 3_000,
        status: 'requires_action',
      }),
    ]);

    await run();

    expect(queued).toHaveLength(3);
    expect(queued.map((envelope) => envelope.event.source)).toEqual([
      { id: SHUTDOWN_RESUME_SOURCE, type: 'internal' },
      { id: SHUTDOWN_RESUME_SOURCE, type: 'internal' },
      { id: SHUTDOWN_RESUME_SOURCE, type: 'internal' },
    ]);
    expect(queued.every((envelope) => envelope.mode === 'continue')).toBe(true);
  });

  it('writes the exact message, the expected delivery id and the time of the cut', async () => {
    const { run, queued } = deposit([job()]);

    await run();

    const [envelope] = queued;
    expect(SHUTDOWN_RESUME_INPUT).toBe(
      'Il y a eu une coupure pour cause de mise à jour. Reprends là où tu en étais.',
    );
    expect(Buffer.from(envelope.input).equals(Buffer.from(SHUTDOWN_RESUME_INPUT))).toBe(true);
    expect(envelope.deliveryId).toBe('shutdown-resume:conversation-1:1000');
    expect(envelope.receivedAt).toBe(CUT_AT);
    expect(envelope.principal).toEqual({ userId: '507f1f77bcf86cd799439011' });
    expect(envelope.target).toEqual({
      agentId: 'agent_coder',
      conversationId: 'conversation-1',
      parentMessageId: 'reply-1',
    });
    expect(envelope.event.payload).toEqual({
      jobCreatedAt: 1_000,
      cutMessageId: 'reply-1',
      userMessageId: 'user-1',
    });
  });

  it('builds the same delivery ids when it runs twice for the same shutdown', async () => {
    const jobs = [job(), job({ conversationId: 'conversation-2', createdAt: 2_000 })];
    const first = deposit(jobs);
    const second = deposit(jobs);

    await first.run();
    await second.run();

    expect(second.queued.map((envelope) => envelope.deliveryId)).toEqual(
      first.queued.map((envelope) => envelope.deliveryId),
    );
  });

  it('starts from the user message when the reply has no id yet, and carries the tenant', async () => {
    const { run, queued } = deposit([job({ responseMessageId: undefined, tenantId: 'tenant-1' })]);

    await run();

    expect(queued[0].target.parentMessageId).toBe('user-1');
    expect(queued[0].principal).toEqual({
      userId: '507f1f77bcf86cd799439011',
      tenantId: 'tenant-1',
    });
  });

  it('skips a generation it cannot address, and queues the others', async () => {
    const { run, queued } = deposit([
      job({ conversationId: undefined }),
      job({ agent_id: undefined }),
      job({ responseMessageId: undefined, userMessage: undefined }),
      job({ conversationId: 'conversation-ok' }),
    ]);

    await run();

    expect(queued.map((envelope) => envelope.target.conversationId)).toEqual(['conversation-ok']);
    expect(logger.warn).toHaveBeenCalledTimes(3);
  });

  it('queues nothing when the setting is absent or turned off', async () => {
    for (const getConfig of [() => undefined, () => ({ ...config, enabled: false })]) {
      const { run, listOwnedActiveJobs, enqueue } = deposit([job()], { getConfig });
      await run();
      expect(listOwnedActiveJobs).not.toHaveBeenCalled();
      expect(enqueue).not.toHaveBeenCalled();
    }
  });

  it('logs a failed deposit and goes on, without throwing', async () => {
    const { run, enqueue } = deposit([job(), job({ conversationId: 'conversation-2' })]);
    enqueue.mockRejectedValueOnce(new Error('queue down'));

    await expect(run()).resolves.toBeUndefined();

    expect(enqueue).toHaveBeenCalledTimes(2);
    expect(logger.error).toHaveBeenCalledTimes(1);
  });

  it('logs a failed listing and lets the shutdown go on', async () => {
    const { run, listOwnedActiveJobs } = deposit([]);
    listOwnedActiveJobs.mockRejectedValueOnce(new Error('store down'));

    await expect(run()).resolves.toBeUndefined();

    expect(logger.error).toHaveBeenCalledTimes(1);
  });
});

describe('when the next instance may take the resume', () => {
  beforeEach(() => jest.clearAllMocks());

  it('holds the resume until after the forced exit of the stopping instance', async () => {
    const enqueue = jest.fn(async (_envelope: unknown, _options?: { availableAt?: Date }) => ({}));
    const run = createShutdownResumeDeposit({
      getConfig: () => config,
      listOwnedActiveJobs: async () => [job()],
      enqueue,
      now: () => CUT_AT,
      getRemainingShutdownMs: () => 9_000,
    });

    await run();

    const [envelope, options] = enqueue.mock.calls[0];
    expect((envelope as AgentContinueTriggerEnvelope).receivedAt).toBe(CUT_AT);
    expect(options?.availableAt?.getTime()).toBe(
      CUT_AT + 9_000 + SHUTDOWN_RESUME_AFTER_EXIT_MARGIN_MS,
    );
  });

  it('stops waiting for the queue before the forced exit, and lets the shutdown go on', async () => {
    jest.useFakeTimers({ now: CUT_AT });
    try {
      const enqueue = jest.fn(() => new Promise<unknown>(() => undefined));
      const run = createShutdownResumeDeposit({
        getConfig: () => config,
        listOwnedActiveJobs: async () => [job()],
        enqueue,
        getRemainingShutdownMs: () => SHUTDOWN_RESUME_DEPOSIT_RESERVE_MS + 4_000,
      });
      let settled = false;
      const done = run().then(() => {
        settled = true;
      });

      await jest.advanceTimersByTimeAsync(3_999);
      expect(settled).toBe(false);
      await jest.advanceTimersByTimeAsync(1);
      await done;

      expect(settled).toBe(true);
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('before the forced exit'),
        expect.anything(),
      );
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('the place of the deposit in the shutdown', () => {
  let exitSpy: jest.SpyInstance;

  beforeEach(() => {
    __resetShutdownStateForTests();
    exitSpy = jest.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
    for (const signal of ['SIGTERM', 'SIGINT', 'SIGQUIT', 'SIGHUP'] as const) {
      process.removeAllListeners(signal);
    }
  });

  afterEach(() => {
    for (const signal of ['SIGTERM', 'SIGINT', 'SIGQUIT', 'SIGHUP'] as const) {
      process.removeAllListeners(signal);
    }
    exitSpy.mockRestore();
    __resetShutdownStateForTests();
  });

  it('runs after the generation grace and before the task that stops the generations', async () => {
    const order: string[] = [];
    registerShutdownTask('generation job manager grace', () => void order.push('grace'), {
      phase: 'pre-drain',
      priority: 200,
    });
    registerShutdownTask('generation job manager prepare', () => void order.push('prepare'), {
      phase: 'pre-drain',
      priority: 100,
    });
    registerShutdownTask('background task admission', () => void order.push('background'), {
      phase: 'pre-drain',
      priority: 110,
    });
    registerShutdownTask('generation job manager', () => void order.push('destroy'), {
      priority: 100,
    });
    const enqueued: { availableAt?: Date }[] = [];
    registerShutdownResumeDeposit({
      getConfig: () => config,
      listOwnedActiveJobs: async () => {
        order.push('deposit');
        return [job()];
      },
      enqueue: async (_envelope: unknown, options?: { availableAt?: Date }) => {
        enqueued.push(options ?? {});
        return {};
      },
    });
    const server = http.createServer();
    Object.defineProperty(server, 'listening', { value: true, configurable: true });
    jest.spyOn(server, 'close').mockImplementation((callback?: (error?: Error) => void) => {
      callback?.();
      return server;
    });
    process.env.SHUTDOWN_TIMEOUT_MS = '30000';
    setupGracefulShutdown(server);
    delete process.env.SHUTDOWN_TIMEOUT_MS;
    const signalAt = Date.now();

    for (const listener of process.listeners('SIGTERM') as NodeJS.SignalsListener[]) {
      listener('SIGTERM');
    }
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(order).toEqual(['grace', 'deposit', 'background', 'prepare', 'destroy']);
    expect(exitSpy).toHaveBeenCalledWith(0);
    expect(enqueued[0].availableAt?.getTime()).toBeGreaterThan(signalAt + 30_000);
  });
});
