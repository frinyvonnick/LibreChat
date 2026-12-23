import { GraphEvents } from '@librechat/agents';
import type { ServerSentEvent } from '~/types';

/**
 * Fork (snotra): the updates of a subagent, kept on the job for the stream resume. Without them a
 * panel reopened after leaving the conversation, or after a reload, only shows what arrives after
 * the return, and can start in the middle of a thought. The client replays `replayEvents` in
 * order, so the panel rebuilds from these.
 *
 * Consecutive fragments of one text or reasoning block of a subagent are kept as one event whose
 * text is their concatenation: replaying it gives the same block. Each panel is routed by its
 * subagent run, so a fragment merges into the last kept event of its own subagent even when
 * another subagent wrote in between. The job rewrites its replay list at each kept event, so the
 * caps bound both the list and that cost.
 *
 * Not kept: numbered updates (`activitySequence`, threaded subagents), which the client orders
 * by number and which resume through their own detached activity stream; and `run_step_delta`,
 * which the panel does not read.
 */
export const SUBAGENT_REPLAY_CAPS = {
  /** Events kept per subagent run; past it only its closing events are kept. */
  maxEventsPerSubagent: 300,
  /** Events kept per job, all subagents together; past it only closing events are kept. */
  maxEventsPerJob: 1_000,
  /** Characters of one merged block; past it the block keeps its head. */
  maxMergedTextChars: 20_000,
  /** Characters of text kept per job, all subagents together; past it fragments are dropped. */
  maxTextCharsPerJob: 200_000,
  /**
   * JSON characters of the whole replay list, tool outputs and the other replayed events of the
   * job included; past it nothing is kept.
   */
  maxReplayJsonCharsPerJob: 1_000_000,
  /** Part of that budget only `stop` and `error` may use, so a panel never stays « running ». */
  closingReserveJsonChars: 50_000,
};

export type SubagentReplayCaps = typeof SUBAGENT_REPLAY_CAPS;

interface SubagentEnvelope {
  parentToolCallId: string;
  subagentRunId?: unknown;
  phase?: unknown;
  data?: unknown;
}

const MERGEABLE_PHASES = new Set(['message_delta', 'reasoning_delta']);
const CLOSING_PHASES = new Set(['run_step_completed', 'run_step_closed', 'stop', 'error']);
/** Only these may use the reserve: tool outputs ride on `run_step_completed` and can be large. */
const RUN_CLOSING_PHASES = new Set(['stop', 'error']);
const SKIPPED_PHASES = new Set(['run_step_delta']);
const TEXT_FIELD_BY_PART_TYPE: Record<string, string> = { text: 'text', think: 'think' };

function envelopeOf(event: ServerSentEvent): SubagentEnvelope | undefined {
  if (!('event' in event) || event.event !== GraphEvents.ON_SUBAGENT_UPDATE) {
    return undefined;
  }
  const data = event.data as (Partial<SubagentEnvelope> & { activitySequence?: unknown }) | null;
  if (data == null || typeof data !== 'object' || typeof data.parentToolCallId !== 'string') {
    return undefined;
  }
  return data.activitySequence == null ? (data as SubagentEnvelope) : undefined;
}

export function isSubagentReplayEvent(event: ServerSentEvent): boolean {
  const envelope = envelopeOf(event);
  return envelope != null && !SKIPPED_PHASES.has(envelope.phase as string);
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

function sameSubagent(left: SubagentEnvelope, right: SubagentEnvelope): boolean {
  return (
    left.parentToolCallId === right.parentToolCallId && left.subagentRunId === right.subagentRunId
  );
}

function sameBlock(previous: SubagentEnvelope, next: SubagentEnvelope): boolean {
  const before = fragmentOf(previous);
  const after = fragmentOf(next);
  return (
    before != null &&
    after != null &&
    sameSubagent(previous, next) &&
    previous.phase === next.phase &&
    before.stepId === after.stepId &&
    before.type === after.type
  );
}

function withinBudget(
  replayEvents: ServerSentEvent[],
  next: ServerSentEvent[],
  caps: SubagentReplayCaps,
  closing: boolean,
): ServerSentEvent[] {
  const budget = closing
    ? caps.maxReplayJsonCharsPerJob
    : caps.maxReplayJsonCharsPerJob - caps.closingReserveJsonChars;
  return JSON.stringify(next).length > budget ? replayEvents : next;
}

/**
 * The replay list with `event` kept: merged into the block of its subagent it continues,
 * appended, or left out past a cap. Returns the same list when nothing changes, so the caller
 * can skip the write.
 */
export function appendSubagentReplayEvent(
  replayEvents: ServerSentEvent[],
  event: ServerSentEvent,
  caps: SubagentReplayCaps = SUBAGENT_REPLAY_CAPS,
): ServerSentEvent[] {
  if (!isSubagentReplayEvent(event)) {
    return replayEvents;
  }
  const envelope = envelopeOf(event)!;
  const fragment = fragmentOf(envelope);
  let lastIndex = -1;
  let ownCount = 0;
  let jobCount = 0;
  let jobText = 0;
  for (let index = 0; index < replayEvents.length; index++) {
    const candidate = envelopeOf(replayEvents[index]);
    if (candidate == null) continue;
    jobCount++;
    jobText += fragmentOf(candidate)?.text.length ?? 0;
    if (sameSubagent(candidate, envelope)) {
      ownCount++;
      lastIndex = index;
    }
  }
  if (fragment != null && jobText >= caps.maxTextCharsPerJob) {
    return replayEvents;
  }
  const last = lastIndex >= 0 ? replayEvents[lastIndex] : undefined;
  const lastEnvelope = last != null ? envelopeOf(last) : undefined;
  if (
    last != null &&
    lastEnvelope != null &&
    fragment != null &&
    sameBlock(lastEnvelope, envelope)
  ) {
    const before = fragmentOf(lastEnvelope)!;
    const room = Math.min(
      caps.maxMergedTextChars - before.text.length,
      caps.maxTextCharsPerJob - jobText,
    );
    if (room <= 0) {
      return replayEvents;
    }
    const text = before.text + fragment.text.slice(0, room);
    const inner = lastEnvelope.data as { delta: Record<string, unknown> };
    const merged = {
      ...last,
      data: {
        ...lastEnvelope,
        data: {
          ...inner,
          delta: { ...inner.delta, content: [{ type: before.type, [before.field]: text }] },
        },
      },
    } as ServerSentEvent;
    const next = replayEvents.slice();
    next[lastIndex] = merged;
    return withinBudget(replayEvents, next, caps, false);
  }
  const closing = CLOSING_PHASES.has(envelope.phase as string);
  if (!closing && (ownCount >= caps.maxEventsPerSubagent || jobCount >= caps.maxEventsPerJob)) {
    return replayEvents;
  }
  const runClosing = RUN_CLOSING_PHASES.has(envelope.phase as string);
  return withinBudget(replayEvents, [...replayEvents, event], caps, runClosing);
}
