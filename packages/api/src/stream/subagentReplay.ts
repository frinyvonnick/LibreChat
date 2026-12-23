import { GraphEvents } from '@librechat/agents';
import type { ServerSentEvent } from '~/types';

/**
 * Fork (snotra): the updates of a subagent, kept on the job for the stream resume. Without them a
 * panel reopened after leaving the conversation, or after a reload, only shows what arrives after
 * the return, and can start in the middle of a thought. The client replays `replayEvents` in
 * order, so the panel rebuilds from these.
 *
 * Consecutive fragments of one text or reasoning block are kept as one event whose text is their
 * concatenation: replaying it gives the same block, and a subagent keeps a few dozen events
 * instead of thousands. The job rewrites its replay list at each event, so both caps also bound
 * that cost.
 */
export const SUBAGENT_REPLAY_CAPS = {
  /** Events kept per subagent (parent tool call); later ones are only streamed live. */
  maxEventsPerSubagent: 400,
  /** Characters of one merged block; past it the block keeps its head. */
  maxMergedTextChars: 20_000,
};

export type SubagentReplayCaps = typeof SUBAGENT_REPLAY_CAPS;

interface SubagentEnvelope {
  parentToolCallId: string;
  subagentRunId?: unknown;
  phase?: unknown;
  data?: unknown;
}

const MERGEABLE_PHASES = new Set(['message_delta', 'reasoning_delta']);
const TEXT_FIELD_BY_PART_TYPE: Record<string, string> = { text: 'text', think: 'think' };

function envelopeOf(event: ServerSentEvent): SubagentEnvelope | undefined {
  if (!('event' in event) || event.event !== GraphEvents.ON_SUBAGENT_UPDATE) {
    return undefined;
  }
  const data = event.data as Partial<SubagentEnvelope> | null | undefined;
  return data != null && typeof data === 'object' && typeof data.parentToolCallId === 'string'
    ? (data as SubagentEnvelope)
    : undefined;
}

export function isSubagentReplayEvent(event: ServerSentEvent): boolean {
  return envelopeOf(event) != null;
}

/** The step id, part type and text of a one-part text or reasoning fragment. */
function fragmentOf(envelope: SubagentEnvelope) {
  if (typeof envelope.phase !== 'string' || !MERGEABLE_PHASES.has(envelope.phase)) {
    return undefined;
  }
  const inner = envelope.data as { id?: unknown; delta?: { content?: unknown } } | undefined;
  const content = inner?.delta?.content;
  if (typeof inner?.id !== 'string' || !Array.isArray(content) || content.length !== 1) {
    return undefined;
  }
  const part = content[0] as Record<string, unknown> | null;
  const field = typeof part?.type === 'string' ? TEXT_FIELD_BY_PART_TYPE[part.type] : undefined;
  if (field == null || typeof part?.[field] !== 'string' || Object.keys(part).length !== 2) {
    return undefined;
  }
  return { stepId: inner.id, type: part.type as string, field, text: part[field] as string };
}

function sameBlock(previous: SubagentEnvelope, next: SubagentEnvelope): boolean {
  const before = fragmentOf(previous);
  const after = fragmentOf(next);
  return (
    before != null &&
    after != null &&
    previous.parentToolCallId === next.parentToolCallId &&
    previous.subagentRunId === next.subagentRunId &&
    previous.phase === next.phase &&
    before.stepId === after.stepId &&
    before.type === after.type
  );
}

/**
 * The replay list with `event` kept: merged into the block it continues, appended, or left out
 * past a cap. Returns the same list when nothing changes, so the caller can skip the write.
 */
export function appendSubagentReplayEvent(
  replayEvents: ServerSentEvent[],
  event: ServerSentEvent,
  caps: SubagentReplayCaps = SUBAGENT_REPLAY_CAPS,
): ServerSentEvent[] {
  const envelope = envelopeOf(event);
  if (envelope == null) {
    return replayEvents;
  }
  const last = replayEvents[replayEvents.length - 1];
  const lastEnvelope = last != null ? envelopeOf(last) : undefined;
  if (lastEnvelope != null && sameBlock(lastEnvelope, envelope)) {
    const before = fragmentOf(lastEnvelope)!;
    const after = fragmentOf(envelope)!;
    if (before.text.length >= caps.maxMergedTextChars) {
      return replayEvents;
    }
    const inner = lastEnvelope.data as { delta: Record<string, unknown> };
    const merged = {
      ...last,
      data: {
        ...lastEnvelope,
        data: {
          ...inner,
          delta: {
            ...inner.delta,
            content: [{ type: before.type, [before.field]: before.text + after.text }],
          },
        },
      },
    } as ServerSentEvent;
    return [...replayEvents.slice(0, -1), merged];
  }
  const kept = replayEvents.filter(
    (candidate) => envelopeOf(candidate)?.parentToolCallId === envelope.parentToolCallId,
  ).length;
  return kept >= caps.maxEventsPerSubagent ? replayEvents : [...replayEvents, event];
}
