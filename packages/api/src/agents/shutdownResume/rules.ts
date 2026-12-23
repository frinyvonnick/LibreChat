import { isShutdownResumeInput, SHUTDOWN_INTERRUPTED_TOOL_OUTPUT } from 'librechat-data-provider';

/** What the adapter reads of the conversation when a `shutdown-resume` delivery runs. */
export interface ShutdownResumeFacts {
  ageMs: number;
  maxAgeMs: number;
  savedAgent: boolean;
  /** A generation of the conversation runs or waits on a card, and it is not this delivery's. */
  otherGenerationActive: boolean;
  backgroundToolPending: boolean;
  latestMessageId?: string;
  /** The message the resume turn follows: the cut reply, or the person's message when the
   * reply was never saved. Absent when neither is in the conversation. */
  resumeFrom?: { messageId: string; isCreatedByUser: boolean; unfinished?: boolean };
  consecutiveResumes: number;
  maxConsecutive: number;
}

export type ShutdownResumeDecision = { resume: true } | { resume: false; reason: string };

const drop = (reason: string): ShutdownResumeDecision => ({ resume: false, reason });

/** Whether the resume turn opens; any doubt drops it, nothing is ever replayed twice. */
export function decideShutdownResume(facts: ShutdownResumeFacts): ShutdownResumeDecision {
  if (facts.ageMs > facts.maxAgeMs) {
    return drop('The cut is older than maxAgeMs.');
  }
  if (!facts.savedAgent) {
    return drop('The conversation has no saved agent.');
  }
  if (facts.otherGenerationActive) {
    return drop('Another generation runs in the conversation.');
  }
  if (facts.backgroundToolPending) {
    return drop('A background command wakes the conversation when it ends.');
  }
  if (facts.resumeFrom == null) {
    return drop('Neither the cut reply nor its message was saved.');
  }
  if (facts.latestMessageId !== facts.resumeFrom.messageId) {
    return drop('The conversation moved on after the cut.');
  }
  if (!facts.resumeFrom.isCreatedByUser && facts.resumeFrom.unfinished !== true) {
    return drop('The reply was finished.');
  }
  if (facts.consecutiveResumes >= facts.maxConsecutive) {
    return drop('The cut turn was already a resume.');
  }
  return { resume: true };
}

interface ChainMessage {
  parentMessageId?: string | null;
  isCreatedByUser?: boolean;
  text?: string | null;
}

/** Resume messages in a row, from the person's message of the cut turn up the thread. */
export function countConsecutiveResumes(
  byId: ReadonlyMap<string, ChainMessage>,
  userMessageId: string,
): number {
  let count = 0;
  let current = byId.get(userMessageId);
  while (current?.isCreatedByUser === true && isShutdownResumeInput(current.text)) {
    count += 1;
    const reply = current.parentMessageId == null ? undefined : byId.get(current.parentMessageId);
    current = reply?.parentMessageId == null ? undefined : byId.get(reply.parentMessageId);
  }
  return count;
}

/** Writes the cut output into each named tool call left without a result. A call without a
 * name is dropped by the formatter while it has no output, so it stays as it is. */
export function withInterruptedToolOutputs(content: unknown): {
  content: unknown[];
  changed: boolean;
} {
  const parts = Array.isArray(content) ? content : [];
  let changed = false;
  const rewritten = parts.map((part) => {
    const call = (part as { type?: unknown; tool_call?: Record<string, unknown> } | null)
      ?.tool_call;
    if (
      (part as { type?: unknown } | null)?.type !== 'tool_call' ||
      call == null ||
      typeof call.name !== 'string' ||
      call.name === '' ||
      call.output != null
    ) {
      return part;
    }
    changed = true;
    return { ...part, tool_call: { ...call, output: SHUTDOWN_INTERRUPTED_TOOL_OUTPUT } };
  });
  return { content: rewritten, changed };
}
