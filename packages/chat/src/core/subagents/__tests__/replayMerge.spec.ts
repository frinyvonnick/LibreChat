/**
 * Fork (snotra): on resume the server replays a subagent's consecutive fragments of one block as
 * one event holding their concatenated text, merged per subagent run even when another subagent
 * wrote in between (`packages/api/src/stream/subagentReplay.ts`). The panel, built by the reducer
 * the stream uses, must come out the same as from the fragments one by one.
 */
import type { SubagentUpdateEvent } from 'librechat-data-provider';
import { reduceSubagentProgress } from '../../../react/subagents/state';

const makeEvent = (
  subagentRunId: string,
  overrides: Partial<SubagentUpdateEvent>,
): SubagentUpdateEvent => ({
  runId: 'parent-run',
  subagentRunId,
  subagentType: 'self',
  subagentAgentId: 'child',
  parentAgentId: 'parent',
  phase: 'start',
  timestamp: '2026-12-23T00:00:00Z',
  ...overrides,
});

const thought = (run: string, think: string) =>
  makeEvent(run, {
    phase: 'reasoning_delta',
    data: { id: `${run}-think`, delta: { content: [{ type: 'think', think }] } },
  });
const words = (run: string, text: string) =>
  makeEvent(run, {
    phase: 'message_delta',
    data: { id: `${run}-words`, delta: { content: [{ type: 'text', text }] } },
  });
const toolStep = (run: string) =>
  makeEvent(run, {
    phase: 'run_step',
    data: {
      id: `${run}-tool`,
      stepDetails: {
        type: 'tool_calls',
        tool_calls: [{ id: `${run}-call`, name: 'bash', args: '{}', type: 'tool_call' }],
      },
    },
  });

/** The panel of one subagent, as the stream reducer builds it from the events it receives. */
function panel(run: string, events: SubagentUpdateEvent[]) {
  let progress = null as ReturnType<typeof reduceSubagentProgress>;
  for (const event of events) {
    if (event.subagentRunId === run) progress = reduceSubagentProgress(progress, [event], 'parent');
  }
  return progress?.contentParts;
}

describe('a subagent panel rebuilt from merged replay fragments', () => {
  it('is the panel the fragments built one by one, with two subagents writing in turn', () => {
    const fragments = [
      makeEvent('a', {}),
      makeEvent('b', {}),
      thought('a', 'I will '),
      thought('b', 'Me '),
      thought('a', 'run it.'),
      thought('b', 'too.'),
      toolStep('a'),
      thought('a', 'Lessons: '),
      words('b', 'Partial '),
      thought('a', 'the third'),
      words('b', 'answer'),
    ];
    const merged = [
      makeEvent('a', {}),
      makeEvent('b', {}),
      thought('a', 'I will run it.'),
      thought('b', 'Me too.'),
      toolStep('a'),
      thought('a', 'Lessons: the third'),
      words('b', 'Partial answer'),
    ];

    for (const run of ['a', 'b']) {
      expect(panel(run, merged)).toEqual(panel(run, fragments));
    }
    expect(JSON.stringify(panel('a', merged))).toContain('Lessons: the third');
  });
});
