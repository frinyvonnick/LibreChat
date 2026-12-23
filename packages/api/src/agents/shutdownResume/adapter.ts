import { logger } from '@librechat/data-schemas';
import { isEphemeralAgentId, SHUTDOWN_RESUME_INPUT } from 'librechat-data-provider';
import type {
  AgentMethods,
  AgentTriggerDeliveryMethods,
  MessageMethods,
} from '@librechat/data-schemas';
import type { TShutdownResumeConfig } from 'librechat-data-provider';
import type { AgentContinueTriggerEnvelope } from '../triggers/envelope';
import type { AgentTriggerDispatchContext } from '../triggers/dispatch';
import type { AgentTriggerContinuePreparation } from '../triggers/host';
import type { QueuedTurnPrecedenceMethods } from '../precedence';
import type { ShutdownResumePayload } from './deposit';
import { countConsecutiveResumes, decideShutdownResume, withInterruptedToolOutputs } from './rules';
import { BACKGROUND_TOOL_COMPLETION_SOURCE } from '../backgroundCompletionWakeup';
import { AgentTriggerExecutionError } from '../triggers/host';
import { getQueuedTurnDeferral } from '../precedence';

const MESSAGE_SELECT =
  'messageId parentMessageId isCreatedByUser text content unfinished createdAt';
/** The latest messages read: the cut turn, the resumes in a row above it, and a margin. */
const MESSAGES_PER_RESUME = 2;
const MESSAGE_MARGIN = 4;
/** Seconds before a resume that cannot read the background commands checks again. */
const UNREADABLE_STATE_RETRY_AFTER_SECONDS = '15';

interface GenerationState {
  status?: unknown;
  metadata?: { idempotencyClientRequestId?: unknown; terminalPersistencePending?: unknown };
}

interface ConversationMessage {
  messageId: string;
  parentMessageId?: string | null;
  isCreatedByUser?: boolean;
  text?: string | null;
  content?: unknown;
  unfinished?: boolean;
}

export interface ShutdownResumeAdapterDeps {
  methods: Pick<MessageMethods, 'getMessages' | 'updateMessage'> &
    Pick<AgentMethods, 'getAgent'> &
    Partial<Pick<AgentTriggerDeliveryMethods, 'listPendingAgentBackgroundToolCompletions'>> &
    QueuedTurnPrecedenceMethods;
  getGenerationJob: (conversationId: string) => Promise<GenerationState | null | undefined>;
  /** `endpoints.agents.shutdownResume` of the instance that delivers the resume. */
  getConfig: () => TShutdownResumeConfig | undefined | Promise<TShutdownResumeConfig | undefined>;
  now?: () => number;
}

function readPayload(envelope: AgentContinueTriggerEnvelope): ShutdownResumePayload | null {
  const payload = envelope.event.payload as Record<string, unknown> | null;
  const optionalString = (value: unknown) => value == null || typeof value === 'string';
  if (
    typeof payload?.jobCreatedAt !== 'number' ||
    !optionalString(payload.cutMessageId) ||
    !optionalString(payload.userMessageId)
  ) {
    return null;
  }
  return payload as unknown as ShutdownResumePayload;
}

function isActive(job: GenerationState | null | undefined): boolean {
  return (
    job?.status === 'running' ||
    job?.status === 'requires_action' ||
    job?.metadata?.terminalPersistencePending === true
  );
}

function retry(message: string, code: string, retryAfter: string): AgentTriggerExecutionError {
  return new AgentTriggerExecutionError(message, {
    mode: 'continue',
    certainty: 'definite',
    code,
    retryable: true,
    status: 409,
    retryAfter,
    deferWithoutAttempt: true,
  });
}

/**
 * Fork (snotra): the `prepareContinue` adapter of the `shutdown-resume` source. When the
 * delivery runs on the next instance, it reads the conversation and opens the resume turn,
 * drops it (`settled`), or waits. On `ready`, a tool call of the cut reply that never got a
 * result receives the explicit cut output, so the model does not read an empty result.
 */
export function createShutdownResumeAdapter(deps: ShutdownResumeAdapterDeps) {
  const { methods } = deps;
  const now = deps.now ?? Date.now;

  /** A failed read is not proof of absence: the resume waits. */
  async function isBackgroundToolPending(userId: string, conversationId: string) {
    const list = methods.listPendingAgentBackgroundToolCompletions;
    if (list == null) {
      return false;
    }
    try {
      const pending = await list({
        user: userId,
        conversationId,
        sourceId: BACKGROUND_TOOL_COMPLETION_SOURCE,
      });
      return pending.completions.length > 0;
    } catch (error) {
      logger.warn('[shutdown-resume] Background commands cannot be read; the resume waits', {
        conversationId,
        error: error instanceof Error ? error.message : String(error),
      });
      throw retry(
        'The resume waits for the background commands to be readable.',
        'BACKGROUND_TOOL_STATE_UNAVAILABLE',
        UNREADABLE_STATE_RETRY_AFTER_SECONDS,
      );
    }
  }

  return async function prepareContinue(
    envelope: AgentContinueTriggerEnvelope,
    context: AgentTriggerDispatchContext,
  ): Promise<AgentTriggerContinuePreparation | undefined> {
    const payload = readPayload(envelope);
    if (payload == null) {
      throw new AgentTriggerExecutionError('The shutdown resume payload is invalid.', {
        mode: 'continue',
        certainty: 'definite',
        code: 'INVALID_SHUTDOWN_RESUME',
        retryable: false,
      });
    }
    const config = await deps.getConfig();
    if (config == null || config.enabled === false) {
      return { status: 'settled' };
    }
    const { userId } = envelope.principal;
    const { conversationId, agentId } = envelope.target;
    const job = await deps.getGenerationJob(conversationId);
    const otherGenerationActive =
      isActive(job) && job?.metadata?.idempotencyClientRequestId !== context.idempotencyKey;
    const backgroundToolPending =
      !otherGenerationActive && (await isBackgroundToolPending(userId, conversationId));
    const queuedTurn = await getQueuedTurnDeferral(methods, envelope, now());
    if (queuedTurn != null) {
      throw queuedTurn;
    }

    const latest = (await methods.getMessages({ user: userId, conversationId }, MESSAGE_SELECT, {
      sort: { createdAt: -1, _id: -1 },
      limit: MESSAGES_PER_RESUME * config.maxConsecutive + MESSAGE_MARGIN,
    })) as ConversationMessage[];
    const byId = new Map(latest.map((item) => [item.messageId, item]));
    const cutReply = payload.cutMessageId == null ? undefined : byId.get(payload.cutMessageId);
    const resumeFrom =
      cutReply ?? (payload.userMessageId == null ? undefined : byId.get(payload.userMessageId));
    const cutTurnUserMessageId = resumeFrom?.isCreatedByUser
      ? resumeFrom.messageId
      : resumeFrom?.parentMessageId;

    /** A deleted agent ends the resume here, rather than failing the turn it would open. */
    const savedAgent =
      !isEphemeralAgentId(agentId) && (await methods.getAgent({ id: agentId }, { _id: 1 })) != null;
    const decision = decideShutdownResume({
      ageMs: now() - envelope.receivedAt,
      maxAgeMs: config.maxAgeMs,
      savedAgent,
      otherGenerationActive,
      backgroundToolPending,
      latestMessageId: latest[0]?.messageId,
      ...(resumeFrom != null && {
        resumeFrom: {
          messageId: resumeFrom.messageId,
          isCreatedByUser: resumeFrom.isCreatedByUser === true,
          unfinished: resumeFrom.unfinished,
        },
      }),
      consecutiveResumes:
        cutTurnUserMessageId == null ? 0 : countConsecutiveResumes(byId, cutTurnUserMessageId),
      maxConsecutive: config.maxConsecutive,
    });
    if (!decision.resume || resumeFrom == null) {
      logger.info('[shutdown-resume] The resume is dropped', {
        conversationId,
        reason: decision.resume ? 'No message to resume from.' : decision.reason,
      });
      return { status: 'settled' };
    }

    if (cutReply != null) {
      const rewritten = withInterruptedToolOutputs(cutReply.content);
      if (rewritten.changed) {
        await methods.updateMessage(userId, {
          messageId: cutReply.messageId,
          content: rewritten.content,
        });
      }
    }
    return { status: 'ready', input: SHUTDOWN_RESUME_INPUT, parentMessageId: resumeFrom.messageId };
  };
}
