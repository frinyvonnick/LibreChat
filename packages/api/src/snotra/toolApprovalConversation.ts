/**
 * Fork (snotra) tool-approval-auto-mode: what the judge reads of the conversation besides this
 * turn's request. The answers the person gave to `ask_user_question` and the turns they typed
 * earlier: a « non » or « l'autre » answered on a question card, or a target named two turns ago,
 * is what tells a call the person asked for from one they refused.
 *
 * Every text here is untrusted data: it is checked at run time, cut to a named bound, and handed
 * to the judge as data, never as an instruction to this code.
 *
 * - Answers: those `collectRetainedAnswers` keeps on the stored branch (an answer counts only when
 *   its field is marked written by the person), then those of the paused turn being resumed, read
 *   from the job's `resolvedAskUserQuestions`, which the authenticated resume request wrote.
 * - Earlier turns: a stored row counts only when it carries the stamp `typedBy` this fork puts on
 *   a message a signed-in person sent (`stampTypedByPerson`), naming this person and this
 *   conversation. Rows written by the trigger host carry no stamp. A message posted to the
 *   messages route or carried by an import loses any `typedBy` it brings (`withoutServerRecords`),
 *   and those paths also mark it `isUserSubmitted`, which never counts. A copy of a shared
 *   conversation keeps the stamp of its source, which names another conversation and never
 *   counts; nor do rows saved before the stamp shipped. A request authenticated by an API key
 *   that `readTurnKind` reads as `user` counts as the person.
 *
 * A failed read gives empty lists: the judge then knows less, and keeps more cards.
 */
import { logger } from '@librechat/data-schemas';
import { toolApprovalAutoModeConversationSchema } from 'librechat-data-provider';
import type { TToolApprovalAutoModeConversation } from 'librechat-data-provider';
import type { RetainedAnswerSource } from '~/agents/hitl/answers';
import { collectRetainedAnswers, orderConversationBranch } from '~/agents/hitl/answers';
import { readTurnKind } from '~/agents/chat/origin';

/** Put before a text cut at its start, as for this turn's request. */
export const TOOL_APPROVAL_CONVERSATION_CUT_MARK = '[…] ';

/** The fields a stored row needs here, on top of those the retained answers read. */
export const TOOL_APPROVAL_CONVERSATION_ROW_FIELDS =
  'messageId parentMessageId conversationId content text isCreatedByUser isUserSubmitted userSubmittedPaths userSubmittedMessageFieldPaths trigger typedBy';

export interface ToolApprovalConversation {
  answers: Array<{ question?: string; answer: string }>;
  earlierUserMessages: string[];
}

/** A message a signed-in person sent in this conversation. */
export interface TypedByStamp {
  user: string;
  conversationId: string;
}

export interface ToolApprovalConversationRow extends RetainedAnswerSource {
  conversationId?: string;
  text?: unknown;
  trigger?: unknown;
  typedBy?: unknown;
}

/** An answer of the paused turn, as `buildResolvedAskUserQuestion` stamps it on the job. */
export interface ResolvedAskUserQuestionStamp {
  request?: unknown;
  output?: unknown;
}

export type ToolApprovalConversationRowQuery = (
  filter: { conversationId: string; user: string },
  select: string,
) => Promise<readonly ToolApprovalConversationRow[] | null | undefined>;

export const EMPTY_TOOL_APPROVAL_CONVERSATION: ToolApprovalConversation = Object.freeze({
  answers: [],
  earlierUserMessages: [],
}) as ToolApprovalConversation;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value != null && typeof value === 'object' && !Array.isArray(value);
}

function isText(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '';
}

/** Cut to `max` code points, keeping the end, so an emoji is never split. */
function bound(text: string, max: number): string {
  const codePoints = Array.from(text);
  return codePoints.length > max
    ? `${TOOL_APPROVAL_CONVERSATION_CUT_MARK}${codePoints.slice(-max).join('')}`
    : text;
}

function latest<T>(items: readonly T[], max: number): T[] {
  return max <= 0 ? [] : items.slice(-max);
}

/** The bounds of the yaml block, with their named defaults. */
export function resolveToolApprovalConversationBounds(
  config: unknown,
): TToolApprovalAutoModeConversation {
  return toolApprovalAutoModeConversationSchema.parse(config ?? {});
}

/**
 * Stamps a user message with the person who sent it and its conversation, when a signed-in person
 * sent this request (`readTurnKind`). Any other turn, and a message without conversation, is
 * returned as it is.
 */
export function stampTypedByPerson<T extends { conversationId?: unknown } | null | undefined>(
  req: { user?: { id?: unknown } } | null | undefined,
  message: T,
): T {
  if (message == null || readTurnKind(req) !== 'user') return message;
  const user = req?.user?.id;
  const { conversationId } = message;
  if (!isText(user) || !isText(conversationId)) return message;
  const typedBy: TypedByStamp = { user, conversationId };
  return { ...message, typedBy };
}

function isTypedByPerson(
  row: ToolApprovalConversationRow,
  person: { userId: string; conversationId: string },
): boolean {
  const stamp = row.typedBy;
  return (
    row.isCreatedByUser === true &&
    row.isUserSubmitted !== true &&
    row.trigger == null &&
    row.conversationId === person.conversationId &&
    isRecord(stamp) &&
    stamp.user === person.userId &&
    stamp.conversationId === person.conversationId
  );
}

/** The turns the person typed on a branch, oldest first, the latest `earlierUserMessagesMax`. */
export function collectEarlierUserMessages(
  branch: readonly ToolApprovalConversationRow[],
  person: { userId: string; conversationId: string },
  bounds: TToolApprovalAutoModeConversation,
): string[] {
  const typed = branch.flatMap((row) =>
    isTypedByPerson(row, person) && isText(row.text) ? [row.text] : [],
  );
  return latest(typed, bounds.earlierUserMessagesMax).map((text) =>
    bound(text, bounds.messageCharactersMax),
  );
}

function readResolvedAnswers(
  stamp: ResolvedAskUserQuestionStamp,
): Array<{ question?: string; answer: string }> {
  const { request, output } = stamp;
  if (!isText(output)) return [];
  if (isRecord(request) && Array.isArray(request.questions)) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(output);
    } catch {
      return [];
    }
    const answers = isRecord(parsed) ? parsed.answers : undefined;
    if (!isRecord(answers)) return [];
    return request.questions.flatMap((question: unknown) => {
      if (!isRecord(question) || !isText(question.id)) return [];
      const answer = Object.getOwnPropertyDescriptor(answers, question.id)?.value;
      if (!isText(answer)) return [];
      return [{ ...(isText(question.question) && { question: question.question }), answer }];
    });
  }
  let question: string | undefined;
  if (isText(request)) {
    question = request;
  } else if (isRecord(request) && isText(request.question)) {
    question = request.question;
  }
  return [{ ...(question != null && { question }), answer: output }];
}

/** Stored answers, then those of the paused turn, oldest first, the latest `answersMax`. */
export function collectConversationAnswers(
  branch: readonly ToolApprovalConversationRow[],
  resolvedThisTurn: readonly unknown[] | undefined,
  bounds: TToolApprovalAutoModeConversation,
): Array<{ question?: string; answer: string }> {
  const stored = collectRetainedAnswers(branch).flatMap((set) => set.answers);
  const current = (Array.isArray(resolvedThisTurn) ? resolvedThisTurn : []).flatMap((stamp) =>
    isRecord(stamp) ? readResolvedAnswers(stamp) : [],
  );
  return latest(
    [...stored, ...current].filter((entry) => isText(entry.answer)),
    bounds.answersMax,
  ).map(({ question, answer }) => ({
    ...(isText(question) && { question: bound(question, bounds.messageCharactersMax) }),
    answer: bound(answer, bounds.messageCharactersMax),
  }));
}

export interface LoadToolApprovalConversationInput {
  getMessages: ToolApprovalConversationRowQuery | undefined;
  conversationId: string | null | undefined;
  userId: string | null | undefined;
  /** The newest row of the branch: this turn's request (or the edited head), also on a resume. */
  branchTipId: string | null | undefined;
  /** Rows the turn holds in memory, read before the stored ones: this turn's request may not be saved yet. */
  pendingRows?: readonly ToolApprovalConversationRow[];
  /** The request was typed this turn and goes to the judge as `userMessages`: not again as an earlier turn. */
  typedThisTurn?: boolean;
  /** This turn's request row, which differs from the tip on an edit; the tip when absent. */
  requestMessageId?: string | null;
  /** `job.metadata.resolvedAskUserQuestions` of a resumed turn. */
  resolvedAskUserQuestions?: readonly unknown[];
  config?: unknown;
}

/** Reads the stored branch once, when the judge is asked; never throws. */
export async function loadToolApprovalConversation({
  getMessages,
  conversationId,
  userId,
  branchTipId,
  pendingRows,
  typedThisTurn = false,
  requestMessageId,
  resolvedAskUserQuestions,
  config,
}: LoadToolApprovalConversationInput): Promise<ToolApprovalConversation> {
  try {
    const bounds = resolveToolApprovalConversationBounds(config);
    let branch: ToolApprovalConversationRow[] = [];
    if (isText(conversationId) && isText(userId) && isText(branchTipId)) {
      const stored =
        getMessages == null
          ? []
          : ((await getMessages(
              { conversationId, user: userId },
              TOOL_APPROVAL_CONVERSATION_ROW_FIELDS,
            )) ?? []);
      branch = orderConversationBranch(
        [
          ...(Array.isArray(pendingRows) ? pendingRows : []),
          ...(Array.isArray(stored) ? stored : []),
        ],
        branchTipId,
      );
    }
    const request = requestMessageId ?? branchTipId;
    const earlier = typedThisTurn ? branch.filter((row) => row.messageId !== request) : branch;
    return {
      answers: collectConversationAnswers(branch, resolvedAskUserQuestions, bounds),
      earlierUserMessages:
        isText(conversationId) && isText(userId)
          ? collectEarlierUserMessages(earlier, { userId, conversationId }, bounds)
          : [],
    };
  } catch (error) {
    logger.warn('[toolApprovalAutoMode] conversation not read for the judge', {
      error: error instanceof Error ? error.name : 'unknown',
    });
    return EMPTY_TOOL_APPROVAL_CONVERSATION;
  }
}
