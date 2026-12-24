/**
 * Fork (snotra): the key of a card in a child panel. That card renders with the child's
 * invocation key as its message id (see `withChildPanelMessageId`), and its place in the
 * child content moves as that content grows, so its key leaves the place out. Kept apart from
 * `nestedSubagents.ts`, which reads the stream state, so the stream state can import it without
 * a cycle.
 */
const KEY_SEPARATOR = '\u0000';

/** Whether a parent message id is itself an invocation key: the card sits in a child panel. */
export function isChildPanelMessageId(parentMessageId: string): boolean {
  return parentMessageId.includes(KEY_SEPARATOR);
}

/** The part index a key keeps: none for a card in a child panel. */
export function keyedPartIndex(parentMessageId: string, partIndex: number): number {
  return isChildPanelMessageId(parentMessageId) ? 0 : partIndex;
}

/**
 * A live child panel's activity, drawn under the child's invocation key. Upstream draws a live
 * child as a conversation turn whose message id it makes up from the call
 * (`<message>:<call>:assistant`): the cards of the subagents the child started keyed themselves
 * from that id and never met the progress the stream routes under the child's key, so they
 * stayed on « Démarrage… » for the whole turn (prod, 24/12).
 */
export function withChildPanelMessageId<Activity extends { messageId?: string }>(
  activity: Activity,
  invocationKey: string,
): Activity {
  return { ...activity, messageId: invocationKey };
}
