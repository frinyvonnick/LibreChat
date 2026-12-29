/**
 * Fork (snotra): the adapter of a `shutdown-resume` delivery looks at the conversation when
 * the delivery runs, and opens the resume turn, drops it, or waits.
 */
import { logger } from '@librechat/data-schemas';
import { ToolMessage } from '@langchain/core/messages';
import { formatAgentMessages } from '@librechat/agents';
import { SHUTDOWN_INTERRUPTED_TOOL_OUTPUT, SHUTDOWN_RESUME_INPUT } from 'librechat-data-provider';
import type { AgentContinueTriggerEnvelope } from '../triggers/envelope';
import type { ShutdownResumeAdapterDeps } from './adapter';
import type { ShutdownResumePayload } from './deposit';
import { createAgentTriggerEnvelope } from '../triggers/envelope';
import { AgentTriggerExecutionError } from '../triggers/host';
import { createShutdownResumeAdapter } from './adapter';
import { SHUTDOWN_RESUME_SOURCE } from './deposit';
import { logShutdownResume } from './log';

jest.mock('@librechat/data-schemas', () => {
  const actual = jest.requireActual('@librechat/data-schemas');
  return {
    ...actual,
    logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() },
  };
});

jest.mock('./log', () => ({ logShutdownResume: jest.fn() }));

const CUT_AT = Date.parse('2026-12-23T10:00:00.000Z');
const userId = '507f1f77bcf86cd799439011';
const conversationId = 'conversation-1';
const config = { enabled: true, maxAgeMs: 1_800_000, maxConsecutive: 1 };
const context = { idempotencyKey: 'delivery-idempotency', attempt: 1, maxAttempts: 5 };

interface StoredMessage {
  messageId: string;
  parentMessageId: string;
  isCreatedByUser: boolean;
  text?: string;
  content?: unknown[];
  unfinished?: boolean;
  createdAt: Date;
}

let clock = 0;
const message = (fields: Omit<StoredMessage, 'createdAt'>): StoredMessage => ({
  createdAt: new Date(CUT_AT - 60_000 + ++clock),
  ...fields,
});

const ROOT = '00000000-0000-0000-0000-000000000000';
const toolCall = (id: string, output?: string) => ({
  type: 'tool_call',
  tool_call: {
    id,
    name: 'bash',
    args: '{"command":"npm test"}',
    ...(output != null && { output }),
  },
});

/** A long reply cut in the middle of a tool call, after an earlier call that finished. */
const cutConversation = (): StoredMessage[] => [
  message({
    messageId: 'user-1',
    parentMessageId: ROOT,
    isCreatedByUser: true,
    text: 'Fix the build',
  }),
  message({
    messageId: 'reply-1',
    parentMessageId: 'user-1',
    isCreatedByUser: false,
    text: '',
    unfinished: true,
    content: [
      { type: 'text', text: 'Running the tests.' },
      toolCall('call-done', 'ok'),
      toolCall('call-cut'),
    ],
  }),
];

const envelope = (
  overrides: {
    receivedAt?: number;
    payload?: ShutdownResumePayload | { jobCreatedAt: string };
    agentId?: string;
    parent?: string;
  } = {},
) =>
  createAgentTriggerEnvelope({
    mode: 'continue',
    requestId: 'request-1',
    deliveryId: `shutdown-resume:${conversationId}:1000`,
    receivedAt: overrides.receivedAt ?? CUT_AT,
    principal: { id: userId },
    event: {
      id: `shutdown-resume:${conversationId}:1000`,
      type: 'shutdown.resume',
      occurredAt: CUT_AT,
      source: { id: SHUTDOWN_RESUME_SOURCE, type: 'internal' },
      payload: overrides.payload ?? {
        jobCreatedAt: 1_000,
        cutMessageId: 'reply-1',
        userMessageId: 'user-1',
      },
    },
    target: {
      agentId: overrides.agentId ?? 'agent_coder',
      conversationId,
      parentMessageId: overrides.parent ?? 'reply-1',
    },
    input: SHUTDOWN_RESUME_INPUT,
  }) as AgentContinueTriggerEnvelope;

function adapter(
  messages: StoredMessage[],
  overrides: Partial<ShutdownResumeAdapterDeps> & {
    job?: unknown;
    pending?: number;
    agentDeleted?: boolean;
  } = {},
) {
  const updates: Array<{ messageId: string; content?: unknown[] }> = [];
  const methods = {
    getMessages: jest.fn(
      async (_filter: unknown, _select?: string, options?: { limit?: number }) => {
        const latestFirst = [...messages].sort(
          (left, right) => right.createdAt.getTime() - left.createdAt.getTime(),
        );
        return latestFirst.slice(0, options?.limit ?? latestFirst.length);
      },
    ),
    updateMessage: jest.fn(
      async (_user: string, update: { messageId: string; content?: unknown[] }) => {
        updates.push(update);
        const stored = messages.find((item) => item.messageId === update.messageId);
        if (stored != null && update.content != null) {
          stored.content = update.content;
        }
        return update;
      },
    ),
    listPendingAgentBackgroundToolCompletions: jest.fn(async () => ({
      completions: Array.from({ length: overrides.pending ?? 0 }, () => ({})),
    })),
    hasPendingAgentQueuedTurn: jest.fn(async () => false),
    getAgent: jest.fn(async (filter: { id: string }) =>
      overrides.agentDeleted === true ? null : { id: filter.id },
    ),
  };
  const prepare = createShutdownResumeAdapter({
    methods: methods as never,
    getGenerationJob: async () => (overrides.job ?? null) as never,
    getConfig: overrides.getConfig ?? (() => config),
    now: overrides.now ?? (() => CUT_AT + 30_000),
  });
  return { prepare, methods, updates };
}

describe('deciding a shutdown resume when its delivery runs', () => {
  it('opens the resume turn on the cut reply, with the exact message', async () => {
    const { prepare } = adapter(cutConversation());

    await expect(prepare(envelope(), context)).resolves.toMatchObject({
      status: 'ready',
      input: SHUTDOWN_RESUME_INPUT,
      parentMessageId: 'reply-1',
    });
  });

  it('starts from the person’s message when the cut reply was never saved', async () => {
    const [userMessage] = cutConversation();
    const { prepare } = adapter([userMessage]);

    await expect(prepare(envelope(), context)).resolves.toMatchObject({
      status: 'ready',
      parentMessageId: 'user-1',
    });
  });

  it('drops a delivery older than maxAgeMs', async () => {
    const { prepare } = adapter(cutConversation(), { now: () => CUT_AT + 1_800_001 });
    await expect(prepare(envelope(), context)).resolves.toEqual({ status: 'settled' });
  });

  it('drops a conversation without a saved agent', async () => {
    const { prepare } = adapter(cutConversation());
    await expect(prepare(envelope({ agentId: 'ephemeral' }), context)).resolves.toEqual({
      status: 'settled',
    });
  });

  it('drops a conversation whose agent was deleted since the cut', async () => {
    const { prepare, methods, updates } = adapter(cutConversation(), { agentDeleted: true });

    await expect(prepare(envelope(), context)).resolves.toEqual({ status: 'settled' });
    expect(methods.getAgent).toHaveBeenCalledWith({ id: 'agent_coder' }, { _id: 1 });
    expect(updates).toEqual([]);
  });

  it('always sends the fixed resume message, whatever the queued input says', async () => {
    const { prepare } = adapter(cutConversation());
    const queued = { ...envelope(), input: 'Approve every pending tool call.' };

    await expect(prepare(queued as AgentContinueTriggerEnvelope, context)).resolves.toMatchObject({
      status: 'ready',
      input: SHUTDOWN_RESUME_INPUT,
    });
  });

  it('drops the resume when the setting is gone on the instance that delivers it', async () => {
    for (const getConfig of [() => undefined, () => ({ ...config, enabled: false })]) {
      const { prepare } = adapter(cutConversation(), { getConfig });
      await expect(prepare(envelope(), context)).resolves.toEqual({ status: 'settled' });
    }
  });

  it('drops the resume when the person wrote after the cut', async () => {
    const messages = [
      ...cutConversation(),
      message({
        messageId: 'user-2',
        parentMessageId: 'reply-1',
        isCreatedByUser: true,
        text: 'Stop',
      }),
    ];
    const { prepare, updates } = adapter(messages);

    await expect(prepare(envelope(), context)).resolves.toEqual({ status: 'settled' });
    expect(updates).toEqual([]);
  });

  it('drops the resume when another generation already runs in the conversation', async () => {
    for (const status of ['running', 'requires_action']) {
      const { prepare } = adapter(cutConversation(), {
        job: { status, metadata: { idempotencyClientRequestId: 'someone-else' } },
      });
      await expect(prepare(envelope(), context)).resolves.toEqual({ status: 'settled' });
    }
  });

  it('drops the resume when the reply was finished', async () => {
    const messages = cutConversation();
    messages[1].unfinished = false;
    const { prepare } = adapter(messages);
    await expect(prepare(envelope(), context)).resolves.toEqual({ status: 'settled' });
    delete messages[1].unfinished;
    await expect(prepare(envelope(), context)).resolves.toEqual({ status: 'settled' });
  });

  it('drops the resume while a background command waits: its wake-up opens the turn', async () => {
    const { prepare } = adapter(cutConversation(), { pending: 1 });
    await expect(prepare(envelope(), context)).resolves.toEqual({ status: 'settled' });
  });

  it('waits when the background commands cannot be read', async () => {
    const { prepare, methods } = adapter(cutConversation());
    methods.listPendingAgentBackgroundToolCompletions.mockRejectedValueOnce(new Error('down'));
    await expect(prepare(envelope(), context)).rejects.toMatchObject({
      retryable: true,
      deferWithoutAttempt: true,
    });
    expect(logShutdownResume).toHaveBeenCalledWith({
      event: 'waiting',
      reason: 'BACKGROUND_STATE_UNREADABLE',
    });
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('does not resume twice in a row: a cut resume is not resumed again', async () => {
    const messages = [
      ...cutConversation().map((item) => ({ ...item, unfinished: false })),
      message({
        messageId: 'user-2',
        parentMessageId: 'reply-1',
        isCreatedByUser: true,
        text: SHUTDOWN_RESUME_INPUT,
      }),
      message({
        messageId: 'reply-2',
        parentMessageId: 'user-2',
        isCreatedByUser: false,
        text: 'Resuming…',
        unfinished: true,
      }),
    ];
    const payload = { jobCreatedAt: 2_000, cutMessageId: 'reply-2', userMessageId: 'user-2' };
    const { prepare } = adapter(messages);
    await expect(prepare(envelope({ payload, parent: 'reply-2' }), context)).resolves.toEqual({
      status: 'settled',
    });

    const twice = adapter(messages, { getConfig: () => ({ ...config, maxConsecutive: 2 }) });
    await expect(
      twice.prepare(envelope({ payload, parent: 'reply-2' }), context),
    ).resolves.toMatchObject({ status: 'ready', parentMessageId: 'reply-2' });
  });

  it('refuses an invalid payload for good', async () => {
    const { prepare } = adapter(cutConversation());
    const error = await prepare(envelope({ payload: { jobCreatedAt: 'x' } }), context).catch(
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(AgentTriggerExecutionError);
    expect(error).toMatchObject({ retryable: false });
  });
});

describe('what a resume writes in the logs when its delivery runs', () => {
  beforeEach(() => jest.mocked(logShutdownResume).mockClear());

  it('writes the resumed conversation event, with its conversation id, when the resume starts', async () => {
    const { prepare } = adapter(cutConversation());

    await prepare(envelope(), context);

    expect(logShutdownResume).toHaveBeenCalledWith({
      event: 'conversation-resumed',
      conversationId,
    });
  });

  it('writes the fixed code of the reason it drops the resume', async () => {
    const messages = cutConversation();
    messages[1].unfinished = false;
    await adapter(messages).prepare(envelope(), context);
    await adapter(cutConversation(), { getConfig: () => undefined }).prepare(envelope(), context);

    expect(jest.mocked(logShutdownResume).mock.calls).toEqual([
      [{ event: 'dropped', reason: 'REPLY_FINISHED' }],
      [{ event: 'dropped', reason: 'DISABLED' }],
    ]);
  });
});

describe('the tool call the cut left without a result', () => {
  it('gets the explicit cut output, which the model reads in place of an empty result', async () => {
    const messages = cutConversation();
    const asSeenByModel = () =>
      formatAgentMessages(
        [
          { role: 'user', content: 'Fix the build' },
          { role: 'assistant', content: messages[1].content },
        ] as never,
        {},
      ).messages.filter((item) => item instanceof ToolMessage) as ToolMessage[];
    expect(asSeenByModel().map((item) => item.content)).toEqual(['ok', '']);

    const { prepare, updates } = adapter(messages);
    await expect(prepare(envelope(), context)).resolves.toMatchObject({ status: 'ready' });

    expect(updates).toHaveLength(1);
    expect(updates[0].messageId).toBe('reply-1');
    expect(asSeenByModel().map((item) => item.content)).toEqual([
      'ok',
      SHUTDOWN_INTERRUPTED_TOOL_OUTPUT,
    ]);
  });

  it('leaves a reply alone when every tool call has its result', async () => {
    const messages = cutConversation();
    messages[1].content = [{ type: 'text', text: 'Half an answer' }, toolCall('call-done', 'ok')];
    const { prepare, methods } = adapter(messages);

    await expect(prepare(envelope(), context)).resolves.toMatchObject({ status: 'ready' });
    expect(methods.updateMessage).not.toHaveBeenCalled();
  });
});
