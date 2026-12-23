/**
 * Fork (snotra): at the end of the shutdown grace, the generations this process still owns,
 * running or paused on an approval card, are listed so each can be resumed after the restart.
 */
jest.spyOn(console, 'log').mockImplementation();

async function configureOwningManager() {
  const { GenerationJobManager } = await import('../GenerationJobManager');
  const { InMemoryJobStore } = await import('../implementations/InMemoryJobStore');
  const { InMemoryEventTransport } = await import('../implementations/InMemoryEventTransport');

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

describe('listing the generations this process owns', () => {
  beforeEach(() => {
    jest.resetModules();
  });

  it('lists running and approval-paused generations with what a resume needs', async () => {
    const { manager, jobStore } = await configureOwningManager();
    await manager.createJob('stream-running', 'user-1', 'conversation-running', {
      initialMetadata: {
        agent_id: 'agent_coder',
        responseMessageId: 'reply-1',
        userMessage: { messageId: 'user-1-message' },
      },
    });
    const paused = await manager.createJob('stream-paused', 'user-2', 'conversation-paused');
    await jobStore.updateJob('stream-paused', { status: 'requires_action' }, paused.createdAt);
    const done = await manager.createJob('stream-done', 'user-3', 'conversation-done');
    await manager.completeJob('stream-done', undefined, done.createdAt);

    const owned = await manager.listOwnedActiveJobs();

    expect(owned.map((job) => [job.streamId, job.status]).sort()).toEqual([
      ['stream-paused', 'requires_action'],
      ['stream-running', 'running'],
    ]);
    const running = owned.find((job) => job.streamId === 'stream-running');
    expect(running).toMatchObject({
      userId: 'user-1',
      conversationId: 'conversation-running',
      agent_id: 'agent_coder',
      responseMessageId: 'reply-1',
      userMessage: { messageId: 'user-1-message' },
    });
    expect(typeof running?.createdAt).toBe('number');
    await manager.destroy();
  });

  it('lists nothing when this process owns no generation', async () => {
    const { manager } = await configureOwningManager();
    await expect(manager.listOwnedActiveJobs()).resolves.toEqual([]);
    await manager.destroy();
  });
});
