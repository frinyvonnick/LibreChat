/**
 * Fork (snotra) user-cancel-wakeup: a background task the person stops with the « Arrêter la
 * tâche » button wakes its parent, which never learned of the stop otherwise (recette du 27/12 :
 * Snotra restait sur « C'est en cours… je te confirme »). A task the parent cancelled itself, by
 * its own tool, keeps upstream's silence: the parent already has the tool's answer.
 */
import type { IConversation, IMessage } from '@librechat/data-schemas';
import type { Response } from 'express';
import type { AgentContinueTriggerEnvelope } from '~/agents/triggers/envelope';
import type { ServerRequest } from '~/types';
import {
  USER_CANCELLED_SUBAGENT_TASK_TTL_MS,
  noteUserCancelledSubagentTask,
  forgetUserCancelledSubagentTask,
  isUserCancelledSubagentTask,
} from './userCancelledSubagentTask';
import { createSubagentCompletionWakeupResolver } from '~/agents/subagentCompletionWakeup';
import { createAgentTriggerEnvelope } from '~/agents/triggers/envelope';
import { createSubagentControlHandler } from '~/agents/control';
import { STOPPED_TASK_FILES_NOTE } from './stoppedTaskFiles';

const NOW = 1_775_000_000_000;

function wakeupEnvelope(): AgentContinueTriggerEnvelope {
  const envelope = createAgentTriggerEnvelope({
    mode: 'continue',
    requestId: 'request-1',
    deliveryId: 'task-1',
    receivedAt: NOW,
    principal: { id: 'user-1', tenantId: 'tenant-1' },
    event: {
      id: 'task-1',
      type: 'subagent.completion',
      occurredAt: NOW,
      source: { id: 'subagent-completion', type: 'internal' },
      payload: {
        taskId: 'task-1',
        threadId: 'thread-1',
        subagentType: 'coder',
        scheduleMCPIdentity: null,
      },
    },
    target: {
      agentId: 'agent_parent_1',
      conversationId: 'conversation-1',
      parentMessageId: 'response-1',
    },
    input: 'pending',
  });
  if (envelope.mode !== 'continue') throw new Error('Expected a continue envelope.');
  return envelope;
}

function cancelledTaskMethods(status: 'cancelled' | 'error' = 'cancelled') {
  const subagentTask: IMessage['subagentTask'] = {
    attemptKey: 'attempt-1',
    parentRunId: 'response-1',
    status,
  };
  const terminal = {
    messageId: 'task-1:assistant',
    conversationId: 'thread-1',
    parentMessageId: 'task-1:user',
    sender: 'coder',
    text: 'Cancelled after 3 seconds.',
    isCreatedByUser: false,
    createdAt: new Date(NOW),
    updatedAt: new Date(NOW),
    subagentTask,
  };
  return {
    getConvo: jest.fn(async (_userId: string, conversationId: string) =>
      conversationId === 'conversation-1'
        ? { conversationId, tenantId: 'tenant-1' }
        : {
            conversationId,
            tenantId: 'tenant-1',
            subagentThread: {
              parentConversationId: 'conversation-1',
              parentMessageId: 'response-1',
              parentAgentId: 'agent_parent_1',
              subagentType: 'coder',
            },
          },
    ),
    getMessages: jest.fn(async (filter: { conversationId: string }) =>
      filter.conversationId === 'conversation-1'
        ? [
            {
              messageId: 'response-1',
              parentMessageId: 'user-1',
              isCreatedByUser: false,
              createdAt: new Date(NOW - 30),
            },
          ]
        : [
            { messageId: 'task-1:user', conversationId: 'thread-1', isCreatedByUser: true },
            terminal,
          ],
    ),
    listActiveSubagentThreadLeases: jest.fn(async () => []),
    claimSubagentTaskResult: jest.fn(async () => ({ status: 'acquired', message: terminal })),
    releaseSubagentTaskResultClaim: jest.fn(async () => true),
  };
}

async function wake(methods: ReturnType<typeof cancelledTaskMethods>) {
  const resolve = createSubagentCompletionWakeupResolver({
    methods: methods as never,
    getGenerationJob: async () => null,
  });
  return resolve(wakeupEnvelope(), { idempotencyKey: 'trigger_claim_1' } as never);
}

describe('a task the person stopped wakes its parent (fork snotra)', () => {
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(NOW);
  });

  afterEach(() => {
    forgetUserCancelledSubagentTask('user-1', 'task-1');
    jest.useRealTimers();
  });

  it('wakes the parent with the cancelled result once the person stopped the task', async () => {
    noteUserCancelledSubagentTask('user-1', 'task-1');
    const methods = cancelledTaskMethods();

    const prepared = await wake(methods);

    expect(prepared?.status).toBe('ready');
    expect(prepared?.status === 'ready' && prepared.input).toContain('has cancelled');
    // The files it was writing stay as the stop left them (decision of 27/12).
    expect(prepared?.status === 'ready' && prepared.input).toContain(STOPPED_TASK_FILES_NOTE);
    expect(methods.releaseSubagentTaskResultClaim).not.toHaveBeenCalled();
  });

  it('keeps upstream silence for a task the parent cancelled itself', async () => {
    const methods = cancelledTaskMethods();

    await expect(wake(methods)).resolves.toEqual({ status: 'settled' });
    expect(methods.releaseSubagentTaskResultClaim).toHaveBeenCalled();
  });

  it('wakes the parent again when the wake-up is replayed with the same claim', async () => {
    noteUserCancelledSubagentTask('user-1', 'task-1');

    const first = await wake(cancelledTaskMethods());
    const replay = await wake(cancelledTaskMethods());

    expect(first?.status).toBe('ready');
    expect(replay?.status).toBe('ready');
  });

  it('forgets a stop older than its bound, and keeps stops apart by person', async () => {
    noteUserCancelledSubagentTask('user-1', 'task-1');
    expect(isUserCancelledSubagentTask('user-2', 'task-1')).toBe(false);
    jest.setSystemTime(NOW + USER_CANCELLED_SUBAGENT_TASK_TTL_MS + 1);
    expect(isUserCancelledSubagentTask('user-1', 'task-1')).toBe(false);
  });

  it('tells the parent of a failed task that its files stay as the failure left them', async () => {
    const prepared = await wake(cancelledTaskMethods('error'));

    expect(prepared?.status === 'ready' && prepared.input).toContain('has error');
    expect(prepared?.status === 'ready' && prepared.input).toContain(STOPPED_TASK_FILES_NOTE);
  });
});

describe('the stop button marks the task before the store cancels it (fork snotra)', () => {
  const child = {
    conversationId: 'child-thread',
    user: 'user-1',
    tenantId: 'tenant-1',
    subagentThread: { parentConversationId: 'parent-conversation' },
  } as IConversation;

  function handlerWith(controlTask: jest.Mock) {
    return createSubagentControlHandler({
      getConvoOwnership: jest
        .fn()
        .mockResolvedValue({ conversationId: 'parent-conversation', tenantId: 'tenant-1' }),
      getSubagentThreadForParent: jest.fn().mockResolvedValue(child),
      getMessages: jest
        .fn()
        .mockResolvedValue([{ messageId: 'task-1:user', subagentTask: { status: 'running' } }]),
      getSubagentTaskControlReceipt: jest.fn().mockResolvedValue(null),
      recordSubagentTaskControlReceipt: jest.fn().mockResolvedValue(true),
      store: { controlTask },
    } as never);
  }

  function press(action: string, extra: Record<string, unknown> = {}) {
    const json = jest.fn();
    const res = { status: jest.fn(() => ({ json })) } as unknown as Response;
    const req = {
      params: { parentConversationId: 'parent-conversation', threadId: 'child-thread' },
      body: { taskId: 'task-1', invocationId: 'invocation-1', action, ...extra },
      user: { id: 'user-1', tenantId: 'tenant-1' },
    } as unknown as ServerRequest;
    return { req, res };
  }

  afterEach(() => {
    forgetUserCancelledSubagentTask('user-1', 'task-1');
  });

  it('marks a cancel, so the wake-up that the cancel starts finds the mark', async () => {
    let markedAtCancel: boolean | undefined;
    const controlTask = jest.fn(async () => {
      markedAtCancel = isUserCancelledSubagentTask('user-1', 'task-1');
      return {
        status: 'cancelled',
        task: { taskId: 'task-1', threadId: 'child-thread', status: 'cancelled' },
      };
    });
    const { req, res } = press('cancel');

    await handlerWith(controlTask)(req, res);

    expect(markedAtCancel).toBe(true);
  });

  it('marks nothing for a message to the task', async () => {
    const controlTask = jest.fn(async () => ({
      status: 'accepted',
      controlId: 'control-1',
      task: { taskId: 'task-1', threadId: 'child-thread', status: 'running' },
    }));
    const { req, res } = press('queue', { message: 'Check the source.' });

    await handlerWith(controlTask)(req, res);

    expect(isUserCancelledSubagentTask('user-1', 'task-1')).toBe(false);
  });

  it('marks nothing when the task had already finished, or its parent had cancelled it', async () => {
    const controlTask = jest.fn(async () => ({
      status: 'not_running',
      task: { taskId: 'task-1', threadId: 'child-thread', status: 'cancelled' },
    }));
    const { req, res } = press('cancel');

    await handlerWith(controlTask)(req, res);

    expect(isUserCancelledSubagentTask('user-1', 'task-1')).toBe(false);
  });
});
