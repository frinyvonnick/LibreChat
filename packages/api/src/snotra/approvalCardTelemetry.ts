/**
 * Fork (snotra) approval-card-telemetry. When a person answers a pause, each card of it leaves one
 * span, from the moment the card was shown (`pendingAction.createdAt`) to the answer: the tool,
 * where the card came from, the decision, the delay and the person's Logto `sub` as `user.id`.
 * An `ask_user_question` answer is a `question`, not a `card`, so the cards of a day can be
 * counted apart from the questions; the sink of 30/12 could do neither (Snotra journal
 * `2026-12-30-mode-auto-tranche-0-mesures-avant.md`).
 *
 * Nothing the model or the person wrote leaves the process: no tool arguments, no question, no
 * answer, no reason text. The reason is reduced to its source (`annotation` for this fork's
 * annotation hook, `hook` for any other text, `unstated` when the card carries none, as a yaml
 * `ask` rule without `reason`) and a short fingerprint, so identical reasons group together.
 * A card that expires or is replaced without an answer leaves no span here.
 */
import { createHash } from 'node:crypto';
import { trace } from '@opentelemetry/api';
import { logger } from '@librechat/data-schemas';
import type { Agents } from 'librechat-data-provider';
import { ASK_USER_QUESTION_TOOL_NAME } from '~/agents/hitl/askUserQuestionTool';
import { ANNOTATION_APPROVAL_REASONS } from './annotationApproval';
import { resolveLogtoSubject } from './toolSearchTelemetry';

export const APPROVAL_CARD_SPAN = 'librechat.approval.card';
const REASON_FINGERPRINT_LENGTH = 12;
const ANNOTATION_REASONS = new Set<string>(Object.values(ANNOTATION_APPROVAL_REASONS));
const DECISION_NAMES: Record<string, string> = {
  approve: 'accept',
  reject: 'refuse',
  edit: 'edit',
  respond: 'respond',
};

export interface ApprovalCardOutcome {
  pendingAction: Agents.PendingAction | undefined;
  /** The decisions of a tool-approval answer, as the resume request carries them. */
  decisions?: readonly { tool_call_id?: unknown; decision?: unknown }[];
  user: unknown;
  /** Epoch milliseconds of the answer. */
  answeredAt: number;
}

function reasonSource(description: unknown): 'annotation' | 'hook' | 'unstated' {
  if (typeof description !== 'string' || description.trim() === '') return 'unstated';
  return ANNOTATION_REASONS.has(description) ? 'annotation' : 'hook';
}

function fingerprint(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, REASON_FINGERPRINT_LENGTH);
}

function emit(
  shownAt: number,
  answeredAt: number,
  attributes: Record<string, string | number>,
): void {
  trace
    .getTracer('snotra.approval-card')
    .startSpan(APPROVAL_CARD_SPAN, {
      startTime: shownAt,
      attributes: { ...attributes, 'snotra.approval.response_ms': answeredAt - shownAt },
    })
    .end(answeredAt);
}

/** Records the answered cards of a pause; never throws, never alters the resume. */
export function recordApprovalCardOutcome({
  pendingAction,
  decisions,
  user,
  answeredAt,
}: ApprovalCardOutcome): void {
  try {
    const payload = pendingAction?.payload;
    const shownAt = pendingAction?.createdAt;
    if (payload == null || typeof shownAt !== 'number') return;
    const common: Record<string, string | number> = { 'user.id': resolveLogtoSubject(user) };
    if (typeof pendingAction?.conversationId === 'string' && pendingAction.conversationId) {
      common['librechat.conversation.id'] = pendingAction.conversationId;
    }
    if (payload.type === 'ask_user_question') {
      emit(shownAt, answeredAt, {
        ...common,
        'snotra.approval.kind': 'question',
        'gen_ai.tool.name': ASK_USER_QUESTION_TOOL_NAME,
        ...(typeof payload.tool_call_id === 'string' &&
          payload.tool_call_id && { 'gen_ai.tool.call.id': payload.tool_call_id }),
        'snotra.approval.decision': 'answered',
        'snotra.approval.batch_size': 1,
      });
      return;
    }
    if (payload.type !== 'tool_approval' || !Array.isArray(payload.action_requests)) return;
    const decided = new Map<unknown, unknown>(
      (decisions ?? []).map((item) => [item?.tool_call_id, item?.decision]),
    );
    const batchSize = payload.action_requests.length;
    for (const request of payload.action_requests) {
      const decision = decided.get(request.tool_call_id);
      const source = reasonSource(request.description);
      emit(shownAt, answeredAt, {
        ...common,
        'snotra.approval.kind': 'card',
        'gen_ai.tool.name': String(request.name),
        'gen_ai.tool.call.id': String(request.tool_call_id),
        'snotra.approval.reason_source': source,
        ...(source !== 'unstated' && {
          'snotra.approval.reason_fingerprint': fingerprint(String(request.description)),
        }),
        'snotra.approval.decision':
          typeof decision === 'string' ? (DECISION_NAMES[decision] ?? 'other') : 'missing',
        'snotra.approval.batch_size': batchSize,
      });
    }
  } catch (error) {
    logger.debug('[approval-card-telemetry] card not recorded', {
      error: error instanceof Error ? error.name : 'unknown',
    });
  }
}
