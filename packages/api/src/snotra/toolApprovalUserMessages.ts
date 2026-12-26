/**
 * Fork (snotra) hook-user-messages: a tool-approval hook reads what the user typed.
 *
 * The SDK's `PreToolUse` input carries the call, never the conversation, and a specialist's state
 * holds only the order its parent wrote. A hook that judges a call against the user's request
 * therefore gets that request from the per-run context (`ToolApprovalHookContext.userMessages`).
 *
 * Only the text a signed-in person sent with this request counts: the turn's origin, set by the
 * route's ingress step from the trigger token, says `user`, and the request is a fresh message,
 * not an edit, a regeneration, a continuation or a compaction, which replay a stored row. No
 * stored row is read. Rows flagged `isCreatedByUser` are also written by the trigger host
 * (events, schedules, `/goal` relaunches, queued turns, channels), copied by forks of someone
 * else's shared conversation and by imports, and none carries a mark that a person typed it here:
 * the `trigger` stamp is missing from rows saved before it shipped, and copies keep every field.
 * Any other turn gives an empty list, so a hook knows it cannot read the request; a caller that
 * builds no list (OpenAI, Responses, Slack routes) gives an empty one too. The list is frozen.
 *
 * Bounded by `snotra.toolApprovalUserMessages.userMessageCharactersMax` of librechat.yaml, in
 * code points so an emoji is never split: the request keeps its end, and starts with a mark when
 * cut, so a hook can tell it was cut.
 */
import { toolApprovalUserMessagesSchema } from 'librechat-data-provider';
import type { TToolApprovalUserMessages } from 'librechat-data-provider';
import type { AppConfig } from '@librechat/data-schemas';
import type { ChatTurnKind } from '~/agents/chat/origin';
import { readTurnKind } from '~/agents/chat/origin';

/** Put before a request cut at its start. */
export const TOOL_APPROVAL_USER_MESSAGE_CUT_MARK = '[…] ';

/** The list of a turn whose request cannot be read. */
const NO_USER_MESSAGES: readonly string[] = Object.freeze([]);

/** Body fields of a turn that replays a stored row instead of sending a fresh message. */
const REPLAY_FIELDS = [
  'isRegenerate',
  'isContinued',
  'editedContent',
  'responseMessageId',
  'compact',
] as const;

/** A chat turn as far as the hook context reads it. */
export interface ToolApprovalTurn {
  /** Who sent the request, from its verified origin (`readTurnKind`). */
  kind: ChatTurnKind | undefined;
  /** The request body. */
  body: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value != null && typeof value === 'object' && !Array.isArray(value);
}

/** The request a person typed this turn, as a list of at most one text, within `bounds`. */
export function collectToolApprovalUserMessages(
  turn: ToolApprovalTurn,
  bounds: TToolApprovalUserMessages,
): readonly string[] {
  const { kind, body } = turn;
  if (kind !== 'user' || !isRecord(body)) {
    return NO_USER_MESSAGES;
  }
  if (REPLAY_FIELDS.some((field) => body[field] != null && body[field] !== false)) {
    return NO_USER_MESSAGES;
  }
  const typed = body.text;
  if (typeof typed !== 'string' || typed.length === 0) {
    return NO_USER_MESSAGES;
  }
  const max = bounds.userMessageCharactersMax;
  const codePoints = Array.from(typed);
  return Object.freeze([
    codePoints.length > max
      ? `${TOOL_APPROVAL_USER_MESSAGE_CUT_MARK}${codePoints.slice(-max).join('')}`
      : typed,
  ]);
}

/** The context a hook factory gets: `userMessages` always a frozen list, empty when none was built. */
export function withToolApprovalUserMessages<Context extends { userMessages?: readonly string[] }>(
  context: Context,
): Context & { userMessages: readonly string[] } {
  const { userMessages } = context;
  if (userMessages == null) {
    return { ...context, userMessages: NO_USER_MESSAGES };
  }
  if (Object.isFrozen(userMessages)) {
    return { ...context, userMessages };
  }
  return { ...context, userMessages: Object.freeze([...userMessages]) };
}

/** {@link collectToolApprovalUserMessages} for a request, with the bound of librechat.yaml. */
export function toolApprovalUserMessages(
  req: { body?: unknown } | null | undefined,
  appConfig: Pick<AppConfig, 'config'> | null | undefined,
): readonly string[] {
  return collectToolApprovalUserMessages(
    { kind: readTurnKind(req), body: req?.body },
    toolApprovalUserMessagesSchema.parse(appConfig?.config?.snotra?.toolApprovalUserMessages ?? {}),
  );
}
