/**
 * Before a rolling update stops this instance, the generations it runs may finish: new ones are
 * refused, running ones keep their streams, and the wait ends when none is left or the budget ends.
 */
jest.spyOn(console, 'log').mockImplementation();

async function configureManager() {
  const { GenerationJobManager } = await import('../GenerationJobManager');
  const { InMemoryJobStore } = await import('../implementations/InMemoryJobStore');
  const { InMemoryEventTransport } = await import('../implementations/InMemoryEventTransport');

  GenerationJobManager.configure({
    jobStore: new InMemoryJobStore(),
    eventTransport: new InMemoryEventTransport(),
    isRedis: false,
    cleanupOnComplete: false,
  });
  GenerationJobManager.initialize();
  return GenerationJobManager;
}

describe('waiting for running generations before shutdown', () => {
  beforeEach(() => {
    jest.resetModules();
  });

  it('refuses new generations and resolves once the running one completes', async () => {
    const manager = await configureManager();
    const job = await manager.createJob('grace-running', 'user-1', 'conversation-1');

    const waited = manager.waitForOwnedJobsToFinish(5_000, 10);
    await expect(manager.createJob('grace-new', 'user-1', 'conversation-2')).rejects.toThrow(
      /shutting down/i,
    );
    await manager.completeJob('grace-running', undefined, job.createdAt);

    await expect(waited).resolves.toBe(true);
    await manager.destroy();
  });

  it('gives up at the end of the budget while a generation still runs', async () => {
    const manager = await configureManager();
    await manager.createJob('grace-slow', 'user-1', 'conversation-1');

    await expect(manager.waitForOwnedJobsToFinish(50, 10)).resolves.toBe(false);
    await manager.destroy();
  });

  it('resolves at once when this process runs no generation', async () => {
    const manager = await configureManager();
    await expect(manager.waitForOwnedJobsToFinish(5_000, 10)).resolves.toBe(true);
    await manager.destroy();
  });
});
