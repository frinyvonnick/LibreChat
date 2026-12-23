import type { SubagentUpdateEvent } from 'librechat-data-provider';
import type { SubagentProgress } from './state';

/**
 * Fork (snotra): on a stream resume the server replays the subagent updates it kept, from each
 * run's `start` (`packages/api/src/stream/subagentReplay.ts`). On a reconnect without reload
 * the panels are still in memory, and these updates carry no number the reducer could use to
 * drop what it already has. A `start` of a run the panel already shows can only be that replay,
 * so the panel restarts from it instead of doubling its text. Numbered updates keep their own
 * ordering and are never replayed this way.
 */
export function restartOnReplayedStart(
  previous: SubagentProgress | null,
  events: SubagentUpdateEvent[],
): SubagentProgress | null {
  const first = events[0];
  return previous != null &&
    first?.phase === 'start' &&
    first.activitySequence == null &&
    first.subagentRunId === previous.subagentRunId
    ? null
    : previous;
}
