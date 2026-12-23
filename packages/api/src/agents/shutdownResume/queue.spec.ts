/**
 * Fork (snotra): while an instance shuts down for an update, its delivery engine takes no
 * delivery (the next instance does), and the internal sources it names can still queue one.
 */
import http from 'http';
import type { AgentTriggerDeliveryPersistence } from '../triggers/service';
import {
  __resetShutdownStateForTests,
  registerShutdownTask,
  setupGracefulShutdown,
} from '../../app/shutdown';
import {
  AgentTriggerServiceUnavailableError,
  createAgentTriggerService,
} from '../triggers/service';
import { createAgentTriggerEnvelope } from '../triggers/envelope';

jest.mock('@librechat/data-schemas', () => {
  const actual = jest.requireActual('@librechat/data-schemas');
  return {
    ...actual,
    logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() },
  };
});

const START = new Date('2026-12-23T10:00:00.000Z');
const address = { address: '127.0.0.1', family: 'IPv4' as const, port: 3080 };
const flush = () => new Promise((resolve) => setImmediate(resolve));
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const userId = '507f1f77bcf86cd799439011';

const continueEnvelope = (sourceId: string, type = 'internal') =>
  createAgentTriggerEnvelope({
    mode: 'continue',
    requestId: `request-${sourceId}`,
    deliveryId: `delivery-${sourceId}`,
    receivedAt: START.getTime(),
    principal: { id: userId },
    target: {
      agentId: 'agent_coder',
      conversationId: 'conversation-1',
      parentMessageId: 'reply-1',
    },
    event: {
      id: `event-${sourceId}`,
      type: 'test.event',
      occurredAt: START.getTime(),
      source: { id: sourceId, type },
    },
    input: 'Continue.',
  });

function deliveryMethods(): AgentTriggerDeliveryPersistence {
  return {
    ensureAgentTriggerDeliveryIndexes: jest.fn(async () => undefined),
    enqueueAgentTriggerDelivery: jest.fn(async (input) => ({
      delivery: {
        id: 'delivery-row-1',
        user: userId,
        deliveryKey: input.deliveryKey,
        fingerprint: input.fingerprint,
        orderingKey: input.orderingKey,
        laneSequence: 1,
        envelope: input.envelope,
        status: 'pending' as const,
        attempts: 0,
        availableAt: input.availableAt,
        createdAt: START,
      },
      replayed: false,
    })),
    claimNextAgentTriggerDelivery: jest.fn(async () => null),
    findEarlierAgentTriggerDelivery: jest.fn(async () => null),
    getAgentTriggerDeliveryBatch: jest.fn(async () => []),
    releaseAgentTriggerDelivery: jest.fn(async () => true),
    beginAgentTriggerDeliveryAttempt: jest.fn(async () => 1),
    deferAgentTriggerDeliveryAttempt: jest.fn(async () => true),
    completeAgentTriggerDelivery: jest.fn(async () => true),
    retireAgentTriggerDelivery: jest.fn(async () => true),
    renewAgentTriggerDeliveryProducerLease: jest.fn(async () => true),
    retryAgentTriggerDelivery: jest.fn(async () => true),
    deadLetterAgentTriggerDelivery: jest.fn(async () => true),
    getAgentTriggerDelivery: jest.fn(async () => null),
    getAgentTriggerDeliveryStatus: jest.fn(async () => null),
    getAgentTriggerDeadLetters: jest.fn(async () => []),
    requeueAgentTriggerDelivery: jest.fn(async () => null),
    countActiveAgentTriggerDeliveriesByUser: jest.fn(async () => 0),
    recoverAgentTriggerLanePublications: jest.fn(async () => 0),
    recoverAgentTriggerBatchReceipts: jest.fn(async () => 0),
    reclaimInactiveAgentTriggerLanes: jest.fn(async () => 0),
    prepareAgentTriggerUserPurge: jest.fn(async () => undefined),
    cancelAgentTriggerUserPurge: jest.fn(async () => true),
    recoverAgentTriggerUserPurges: jest.fn(async () => 0),
    deleteAgentTriggerDeliveriesByUser: jest.fn(async () => undefined),
  };
}

describe('the delivery queue while this instance shuts down', () => {
  let exitSpy: jest.SpyInstance;
  let savedListeners: NodeJS.SignalsListener[];
  let releaseGrace: () => void;

  /** SIGTERM, then the shutdown holds in the generation grace (pre-drain, priority 200),
   * before the delivery engine stops (priority 100). */
  const signalAndHoldInGrace = async () => {
    const server = http.createServer();
    Object.defineProperty(server, 'listening', { value: true, configurable: true });
    jest.spyOn(server, 'close').mockImplementation((callback?: (error?: Error) => void) => {
      callback?.();
      return server;
    });
    registerShutdownTask(
      'generation job manager grace',
      () => new Promise<void>((resolve) => (releaseGrace = resolve)),
      { phase: 'pre-drain', priority: 200 },
    );
    setupGracefulShutdown(server);
    for (const listener of process.listeners('SIGTERM') as NodeJS.SignalsListener[]) {
      listener('SIGTERM');
    }
    await flush();
  };

  beforeEach(() => {
    __resetShutdownStateForTests();
    exitSpy = jest.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
    savedListeners = process.listeners('SIGTERM').slice() as NodeJS.SignalsListener[];
    for (const signal of ['SIGTERM', 'SIGINT', 'SIGQUIT', 'SIGHUP'] as const) {
      process.removeAllListeners(signal);
    }
    releaseGrace = () => undefined;
  });

  afterEach(async () => {
    releaseGrace();
    await flush();
    for (const signal of ['SIGTERM', 'SIGINT', 'SIGQUIT', 'SIGHUP'] as const) {
      process.removeAllListeners(signal);
    }
    savedListeners.forEach((listener) => process.on('SIGTERM', listener));
    exitSpy.mockRestore();
    __resetShutdownStateForTests();
  });

  it('takes no delivery once the shutdown has begun, leaving it pending for the next instance', async () => {
    const methods = deliveryMethods();
    const service = createAgentTriggerService({
      methods,
      deliveryOptions: { tickMs: 5 },
      shutdownAdmittedSources: new Set(['goal-continue']),
    });
    await service.initialize({ address });
    await wait(20);
    expect(methods.claimNextAgentTriggerDelivery).toHaveBeenCalled();

    await signalAndHoldInGrace();
    jest.mocked(methods.claimNextAgentTriggerDelivery).mockClear();
    await service.enqueue(continueEnvelope('goal-continue'));
    await wait(50);

    expect(methods.enqueueAgentTriggerDelivery).toHaveBeenCalledTimes(1);
    expect(methods.claimNextAgentTriggerDelivery).not.toHaveBeenCalled();
    releaseGrace();
    await service.stop();
  });

  it('queues a delivery of an admitted internal source during the shutdown, and refuses any other', async () => {
    const methods = deliveryMethods();
    const service = createAgentTriggerService({
      methods,
      deliveryOptions: { tickMs: 60_000 },
      shutdownAdmittedSources: new Set(['goal-continue', 'shutdown-resume']),
    });
    await service.initialize({ address });
    await signalAndHoldInGrace();

    await expect(service.enqueue(continueEnvelope('shutdown-resume'))).resolves.toMatchObject({
      status: 'pending',
    });
    await expect(service.enqueue(continueEnvelope('goal-continue'))).resolves.toMatchObject({
      status: 'pending',
    });
    await expect(
      service.enqueue(continueEnvelope('goal-continue', 'webhook')),
    ).rejects.toBeInstanceOf(AgentTriggerServiceUnavailableError);
    await expect(service.enqueue(continueEnvelope('subagent-completion'))).rejects.toBeInstanceOf(
      AgentTriggerServiceUnavailableError,
    );
    expect(methods.enqueueAgentTriggerDelivery).toHaveBeenCalledTimes(2);
    releaseGrace();
    await service.stop();
  });

  it('keeps refusing every delivery during the shutdown when no source is admitted', async () => {
    const methods = deliveryMethods();
    const service = createAgentTriggerService({ methods, deliveryOptions: { tickMs: 60_000 } });
    await service.initialize({ address });
    await signalAndHoldInGrace();

    await expect(service.enqueue(continueEnvelope('goal-continue'))).rejects.toBeInstanceOf(
      AgentTriggerServiceUnavailableError,
    );
    expect(methods.enqueueAgentTriggerDelivery).not.toHaveBeenCalled();
    releaseGrace();
    await service.stop();
  });

  it('refuses an internal delivery when the queue never started on this instance', async () => {
    const methods = deliveryMethods();
    const service = createAgentTriggerService({
      methods,
      shutdownAdmittedSources: new Set(['goal-continue']),
    });
    await signalAndHoldInGrace();

    await expect(service.enqueue(continueEnvelope('goal-continue'))).rejects.toBeInstanceOf(
      AgentTriggerServiceUnavailableError,
    );
    releaseGrace();
    await service.stop();
  });
});
