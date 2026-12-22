/**
 * Fork (snotra): before a rolling update stops this instance, the generations it runs may finish.
 * New ones are refused, running ones keep their streams, and the wait ends when none is left or
 * the grace ends.
 */
import type { ShutdownTaskOptions } from '../../app/shutdown';
import { registerGenerationGrace, waitForRunningGenerations } from './generationGrace';

jest.spyOn(console, 'log').mockImplementation();

async function configureManager() {
  const { GenerationJobManager } = await import('../../stream/GenerationJobManager');
  const { InMemoryJobStore } = await import('../../stream/implementations/InMemoryJobStore');
  const { InMemoryEventTransport } = await import(
    '../../stream/implementations/InMemoryEventTransport'
  );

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

    const waited = waitForRunningGenerations(manager, 5_000, 10);
    await expect(manager.createJob('grace-new', 'user-1', 'conversation-2')).rejects.toThrow(
      /shutting down/i,
    );
    await manager.completeJob('grace-running', undefined, job.createdAt);

    await expect(waited).resolves.toBe(true);
    await manager.destroy();
  });

  it('gives up at the end of the grace while a generation still runs', async () => {
    const manager = await configureManager();
    await manager.createJob('grace-slow', 'user-1', 'conversation-1');

    await expect(waitForRunningGenerations(manager, 50, 10)).resolves.toBe(false);
    await manager.destroy();
  });

  it('resolves at once when this process runs no generation', async () => {
    const manager = await configureManager();
    await expect(waitForRunningGenerations(manager, 5_000, 10)).resolves.toBe(true);
    await manager.destroy();
  });
});

describe('registering the generation grace as a shutdown task', () => {
  const manager = { refuseNewJobs: jest.fn(), getOwnedJobCount: () => 0 };

  it('registers nothing without a grace, so shutdown keeps the upstream behaviour', () => {
    const register = jest.fn();
    registerGenerationGrace(0, manager, register);
    expect(register).not.toHaveBeenCalled();
  });

  it('runs before the pre-drain task that stops the generations', async () => {
    const register = jest.fn<void, [string, () => void | Promise<void>, ShutdownTaskOptions?]>();
    registerGenerationGrace(30_000, manager, register);

    expect(register).toHaveBeenCalledTimes(1);
    const [, task, options] = register.mock.calls[0];
    /** Upstream's 'generation job manager prepare' runs in pre-drain at priority 100. */
    expect(options).toEqual({ phase: 'pre-drain', priority: 200 });
    await task();
    expect(manager.refuseNewJobs).toHaveBeenCalled();
  });
});
