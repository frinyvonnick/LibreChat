/**
 * Fork (snotra) live-file-write: a stop leaves the files a task was writing as they are, half
 * written if need be (decision of 27/12, « le fichier reste en l'état »). The parent must know
 * it, so the result of a `check_background_task` cancel says so.
 */
import { InMemorySubagentTaskStore } from '@librechat/agents';
import { STOPPED_TASK_FILES_NOTE, withStoppedTaskFilesNote } from './stoppedTaskFiles';
import { runCheckBackgroundTask } from '~/agents/background';

describe('the files of a stopped task', () => {
  it('adds the note to a stopped or failed task, and to nothing else', () => {
    for (const status of ['cancelled', 'error']) {
      expect(withStoppedTaskFilesNote({ status, background_task_id: 't' })).toEqual({
        status,
        background_task_id: 't',
        files_note: STOPPED_TASK_FILES_NOTE,
      });
    }
    for (const status of ['completed', 'running', 'not_running', 'accepted', 'invalid']) {
      const payload = { status, background_task_id: 't' };
      expect(withStoppedTaskFilesNote(payload)).toBe(payload);
    }
  });

  it('tells the parent in the result of a check_background_task cancel', async () => {
    const store = new InMemorySubagentTaskStore();
    const scopeId = 'owner:parent-thread';
    const started = store.start({
      scopeId,
      idempotencyKey: 'parent-run:parent-agent:call-stop',
      parentRunId: 'parent-run',
      parentAgentId: 'parent-agent',
      parentToolCallId: 'call-stop',
      input: 'Edit x.gd.',
      subagentKind: 'agent',
      subagentType: 'coder',
      run: ({ signal }) =>
        new Promise((_, reject) =>
          signal.addEventListener('abort', () => reject(new Error('stopped'))),
        ),
    });
    if (!started.accepted) throw new Error('Expected subagent task to start.');

    const result = JSON.parse(
      await runCheckBackgroundTask({
        userId: 'owner',
        conversationId: 'parent-thread',
        args: { background_task_id: started.task.taskId, action: 'cancel' },
        subagentTasks: { store, scopeId },
      }),
    );

    expect(result.files_note).toBe(STOPPED_TASK_FILES_NOTE);
  });

  function startTask(
    store: InMemorySubagentTaskStore,
    scopeId: string,
    run: () => Promise<{ content: string }>,
  ) {
    const started = store.start({
      scopeId,
      idempotencyKey: `parent-run:parent-agent:${Math.random()}`,
      parentRunId: 'parent-run',
      parentAgentId: 'parent-agent',
      parentToolCallId: 'call-x',
      input: 'Edit x.gd.',
      subagentKind: 'agent',
      subagentType: 'coder',
      run,
    });
    if (!started.accepted) throw new Error('Expected subagent task to start.');
    return started.task.taskId;
  }

  async function settled(store: InMemorySubagentTaskStore, scopeId: string, taskId: string) {
    for (let i = 0; i < 50 && store.get(scopeId, taskId)?.status === 'running'; i++) {
      await new Promise((resolve) => setImmediate(resolve));
    }
  }

  it('adds no note to the cancel of a task that had already finished', async () => {
    const store = new InMemorySubagentTaskStore();
    const scopeId = 'owner:parent-thread';
    const taskId = startTask(store, scopeId, async () => ({ content: 'done' }));
    await settled(store, scopeId, taskId);

    const result = JSON.parse(
      await runCheckBackgroundTask({
        userId: 'owner',
        conversationId: 'parent-thread',
        args: { background_task_id: taskId, action: 'cancel' },
        subagentTasks: { store, scopeId },
      }),
    );

    expect(result.files_note).toBeUndefined();
  });

  it('tells the parent when it polls a task that failed', async () => {
    const store = new InMemorySubagentTaskStore();
    const scopeId = 'owner:parent-thread';
    const taskId = startTask(store, scopeId, async () => {
      throw new Error('provider down');
    });
    await settled(store, scopeId, taskId);

    const result = JSON.parse(
      await runCheckBackgroundTask({
        userId: 'owner',
        conversationId: 'parent-thread',
        args: { background_task_id: taskId },
        subagentTasks: { store, scopeId },
      }),
    );

    expect(result.status).toBe('error');
    expect(result.files_note).toBe(STOPPED_TASK_FILES_NOTE);
  });
});
