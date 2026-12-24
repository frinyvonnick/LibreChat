/**
 * Fork (snotra): `ownedJobsDrainedAtShutdown` tells the shutdown resume release whether every
 * generation this process owned at its teardown recorded its drain, so that none can still
 * write after the release. It is set only once the teardown itself went through.
 */
import { createChatFinalization } from './chatFinalization';
import { haveDrainReceipts } from './drainReceipts';

jest.mock('@librechat/data-schemas', () => {
  const actual = jest.requireActual('@librechat/data-schemas');
  return {
    ...actual,
    logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() },
  };
});

async function managerWithOneJob({ drainOnAbort = true } = {}) {
  const { GenerationJobManagerClass } = await import('./GenerationJobManager');
  const { InMemoryJobStore } = await import('./implementations/InMemoryJobStore');
  const { InMemoryEventTransport } = await import('./implementations/InMemoryEventTransport');
  const manager = new GenerationJobManagerClass();
  const jobStore = new InMemoryJobStore();
  manager.configure({
    jobStore,
    eventTransport: new InMemoryEventTransport(),
    isRedis: false,
    cleanupOnComplete: true,
  });
  manager.initialize();
  const job = await manager.createJob('conversation-1', 'user-1', 'conversation-1');
  const finalization = createChatFinalization({
    jobs: manager,
    streamId: 'conversation-1',
    createdAt: job.createdAt,
    provider: job.metadata.providerExecutionId,
    signal: job.abortController.signal,
    failure: {
      req: {},
      read: () => ({ content: [], turn: {} }),
      save: async () => undefined,
      settle: async () => undefined,
    },
  });
  await finalization.begin();
  /** The generation stops on the teardown's abort and records its drain, as `request.js` does. */
  const generation = new Promise<void>((resolve) =>
    job.abortController.signal.addEventListener(
      'abort',
      () => {
        if (!drainOnAbort) {
          return resolve();
        }
        void finalization
          .claim({ text: 'cut' })
          .then(() => finalization.drain())
          .then(resolve);
      },
      { once: true },
    ),
  );
  return { manager, jobStore, generation, finalization };
}

describe('whether the owned generations drained at the shutdown teardown', () => {
  it('is true once every owned generation recorded its drain during the teardown', async () => {
    const { manager, generation } = await managerWithOneJob();
    expect(manager.ownedJobsDrainedAtShutdown).toBe(false);

    manager.prepareForShutdown();
    await manager.destroy({ settlementBudgetMs: 5_000 });
    await generation;

    expect(manager.ownedJobsDrainedAtShutdown).toBe(true);
  });

  it('stays false when the teardown fails after the generations drained', async () => {
    const { manager, jobStore, generation } = await managerWithOneJob();
    jest.spyOn(jobStore, 'destroy').mockRejectedValueOnce(new Error('store down'));

    manager.prepareForShutdown();
    await expect(manager.destroy({ settlementBudgetMs: 5_000 })).rejects.toThrow('store down');
    await generation;

    expect(manager.ownedJobsDrainedAtShutdown).toBe(false);
  });
});

describe('a generation claimed terminal before the teardown, still writing its reply', () => {
  it('keeps the flag false while its provider execution is still open', async () => {
    /** Its reply write outlasts the settlement budget: no drain comes during the teardown. */
    const { manager, finalization } = await managerWithOneJob({ drainOnAbort: false });
    /** `claim()` moves the job to a terminal status before the reply is saved and the drain
     * recorded: the job leaves the owned active jobs while it still writes. */
    await finalization.claim({ text: 'done' });

    manager.prepareForShutdown();
    await manager.destroy({ settlementBudgetMs: 50 });

    expect(manager.ownedJobsDrainedAtShutdown).toBe(false);
  });
});

describe('haveDrainReceipts', () => {
  it('never counts a generation without a provider execution as drained', async () => {
    const hasReceipt = jest.fn(async () => true);

    await expect(
      haveDrainReceipts([{ streamId: 'conversation-1', createdAt: 1 }], hasReceipt),
    ).resolves.toBe(false);
    await expect(
      haveDrainReceipts(
        [{ streamId: 'conversation-1', createdAt: 1, providerExecutionId: '' }],
        hasReceipt,
      ),
    ).resolves.toBe(false);
    expect(hasReceipt).not.toHaveBeenCalled();
  });
});
