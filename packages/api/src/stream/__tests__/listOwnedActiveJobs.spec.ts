/**
 * Fork (snotra): at the end of the shutdown grace, the generations this process still owns,
 * running or paused on an approval card, are listed so each can be resumed after the restart.
 * The card is shown through `approvals.pause`, the path `request.js` takes at the HITL pause.
 */
import type { GenerationJobManagerClass } from '../GenerationJobManager';
import { buildToolApprovalPayload } from '~/agents/hitl/__fixtures__/approval';
import { buildPendingAction } from '~/agents/hitl/policy';

jest.spyOn(console, 'log').mockImplementation();

async function showApprovalCard(manager: GenerationJobManagerClass, streamId: string) {
  const payload = buildToolApprovalPayload([
    { name: 'bash', arguments: { command: 'rm -rf build' }, tool_call_id: `call-${streamId}` },
  ]);
  const action = buildPendingAction(payload, {
    streamId,
    conversationId: streamId,
    runId: `run-${streamId}`,
    responseMessageId: `reply-${streamId}`,
  });
  expect(await manager.approvals.pause(streamId, action)).toBe(true);
  return action;
}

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
    const { manager } = await configureOwningManager();
    await manager.createJob('stream-running', 'user-1', 'conversation-running', {
      initialMetadata: {
        agent_id: 'agent_coder',
        responseMessageId: 'reply-1',
        userMessage: { messageId: 'user-1-message' },
      },
    });
    await manager.createJob('stream-paused', 'user-2', 'conversation-paused');
    await showApprovalCard(manager, 'stream-paused');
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

  it('lists an approved card once, as the running generation it became', async () => {
    const { manager } = await configureOwningManager();
    const job = await manager.createJob('stream-approved', 'user-1', 'conversation-approved');
    const action = await showApprovalCard(manager, 'stream-approved');

    expect(await manager.approvals.resolve('stream-approved', action.actionId)).toBe(true);

    const owned = await manager.listOwnedActiveJobs();
    expect(owned.map((listed) => [listed.streamId, listed.status, listed.createdAt])).toEqual([
      ['stream-approved', 'running', job.createdAt],
    ]);
    await manager.destroy();
  });

  it('no longer lists a card that expired or a paused generation that was stopped', async () => {
    const { manager } = await configureOwningManager();
    await manager.createJob('stream-expired', 'user-1', 'conversation-expired');
    const expiring = await showApprovalCard(manager, 'stream-expired');
    await manager.createJob('stream-stopped', 'user-2', 'conversation-stopped');
    await showApprovalCard(manager, 'stream-stopped');

    expect(await manager.approvals.expire('stream-expired', expiring.actionId)).toBe(true);
    await manager.abortJob('stream-stopped');

    await expect(manager.listOwnedActiveJobs()).resolves.toEqual([]);
    await manager.destroy();
  });

  it('does not list a paused generation that another instance resumed', async () => {
    const { manager, jobStore } = await configureOwningManager();
    const job = await manager.createJob('stream-elsewhere', 'user-1', 'conversation-elsewhere');
    await showApprovalCard(manager, 'stream-elsewhere');

    /** With Redis, the approval click can land on another instance: the shared job runs
     *  again there, and this process never hears `onResumed`. */
    await jobStore.updateJob('stream-elsewhere', { status: 'running' }, job.createdAt);

    await expect(manager.listOwnedActiveJobs()).resolves.toEqual([]);
    await manager.destroy();
  });

  it('does not list a card another instance posed again after resuming it', async () => {
    const { manager, jobStore } = await configureOwningManager();
    const job = await manager.createJob('stream-again', 'user-1', 'conversation-again');
    const first = await showApprovalCard(manager, 'stream-again');

    /** The click lands on another instance, whose resumed run stops on a second card: the
     *  same epoch, a new action, and this process heard nothing of it. */
    await jobStore.updateJob(
      'stream-again',
      {
        status: 'requires_action',
        pendingAction: { ...first, actionId: 'action-posed-elsewhere' },
      },
      job.createdAt,
    );

    await expect(manager.listOwnedActiveJobs()).resolves.toEqual([]);
    await manager.destroy();
  });

  it('lists nothing when this process owns no generation', async () => {
    const { manager } = await configureOwningManager();
    await expect(manager.listOwnedActiveJobs()).resolves.toEqual([]);
    await manager.destroy();
  });
});
