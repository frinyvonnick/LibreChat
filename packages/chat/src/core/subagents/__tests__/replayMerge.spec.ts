/**
 * Fork (snotra): on resume the server replays a subagent's consecutive fragments of one block as
 * one event holding their concatenated text (`packages/api/src/stream/subagentReplay.ts`). The
 * panel must come out the same as from the fragments one by one.
 */
import type { SubagentUpdateEvent } from 'librechat-data-provider';
import { aggregateSubagentContent } from '../../__fixtures__/subagents';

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
    data: { id: 'step-think', delta: { content: [{ type: 'think', think }] } },
  });
const words = (text: string) =>
  makeEvent({
    phase: 'message_delta',
    data: { id: 'step-words', delta: { content: [{ type: 'text', text }] } },
  });
const toolStep = makeEvent({
  phase: 'run_step',
  data: {
    id: 'step-tool',
    stepDetails: {
      type: 'tool_calls',
      tool_calls: [{ id: 'call-1', name: 'bash', args: '{}', type: 'tool_call' }],
    },
  },
});

describe('a subagent panel rebuilt from merged replay fragments', () => {
  it('is the panel the fragments built one by one', () => {
    const fragments = [
      thought('I will '),
      thought('run it.'),
      toolStep,
      thought('Lessons: '),
      thought('the third'),
      words('Partial '),
      words('answer'),
    ];
    const merged = [
      thought('I will run it.'),
      toolStep,
      thought('Lessons: the third'),
      words('Partial answer'),
    ];

    expect(aggregateSubagentContent(merged)).toEqual(aggregateSubagentContent(fragments));
  });
});
