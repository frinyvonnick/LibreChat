/**
 * Fork (snotra): on a reconnect without reload (network cut, tab back in front on a phone) the
 * client resumes the stream and replays the subagent updates the server kept, over the panels
 * still in memory. Those updates carry no number, so the reducer cannot drop the ones it already
 * has: the replayed `start` of a known run restarts the panel instead of doubling its text.
 */
import type { SubagentUpdateEvent } from 'librechat-data-provider';
import type { SubagentProgress } from '../state';
import { restartOnReplayedStart } from '../replayRestart';
import { reduceSubagentProgress } from '../state';

const makeEvent = (overrides: Partial<SubagentUpdateEvent>): SubagentUpdateEvent => ({
  runId: 'parent-run',
  subagentRunId: 'child-run',
  subagentType: 'self',
  subagentAgentId: 'child',
  parentAgentId: 'parent',
  phase: 'start',
  timestamp: '2026-12-23T00:00:00Z',
  ...overrides,
});
const thought = (think: string) =>
  makeEvent({
    phase: 'reasoning_delta',
    data: { id: 'think', delta: { content: [{ type: 'think', think }] } },
  });

/** What `applySubagentProgress` does with each event of the parent stream. */
function apply(previous: SubagentProgress | null, events: SubagentUpdateEvent[]) {
  return events.reduce<SubagentProgress | null>(
    (progress, event) =>
      reduceSubagentProgress(restartOnReplayedStart(progress, [event]), [event], 'parent', true),
    previous,
  );
}

describe('a subagent panel on a resume without reload', () => {
  it('rebuilds from the replayed updates instead of doubling its text', () => {
    const live = apply(null, [makeEvent({}), thought('Bonjour '), thought('à tous')]);

    const resumed = apply(live, [makeEvent({}), thought('Bonjour à tous'), thought(', suite')]);

    expect(JSON.stringify(live?.contentParts)).toContain('Bonjour à tous');
    expect(resumed?.contentParts).toEqual(
      apply(null, [makeEvent({}), thought('Bonjour à tous, suite')])?.contentParts,
    );
  });

  it('keeps the panel of another run, and numbered updates as they are', () => {
    const live = apply(null, [makeEvent({}), thought('Bonjour')]);
    const otherRun = makeEvent({ subagentRunId: 'second-run' });
    const numbered = makeEvent({ activitySequence: 0 } as Partial<SubagentUpdateEvent>);

    expect(restartOnReplayedStart(live, [otherRun])).toBe(live);
    expect(restartOnReplayedStart(live, [numbered])).toBe(live);
    expect(restartOnReplayedStart(live, [thought('x')])).toBe(live);
  });
});
