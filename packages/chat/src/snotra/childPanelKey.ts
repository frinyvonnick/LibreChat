/**
 * Fork (snotra): the key of a card in a child panel. That card renders with the child's
 * invocation key as its message id, and its place in the child content moves as that content
 * grows, so its key leaves the place out. Kept apart from `nestedSubagents.ts`, which reads the
 * stream state, so the stream state can import it without a cycle.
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
