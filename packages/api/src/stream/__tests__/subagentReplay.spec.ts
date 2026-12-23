/**
 * Fork (snotra): a subagent's updates are kept for the stream resume, so a panel reopened after
 * leaving the conversation (or a reload) rebuilds every step and the thought in progress from its
 * first word, instead of starting with what arrives after the return.
 */
import { GraphEvents, createContentAggregator } from '@librechat/agents';
import type { SubagentActivityUpdateEvent } from '~/agents/subagentActivity';
import type { SubagentReplayCaps } from '../subagentReplay';
import type { ServerSentEvent } from '~/types';
import { InMemoryEventTransport } from '~/stream/implementations/InMemoryEventTransport';
import { appendSubagentReplayEvent, SUBAGENT_REPLAY_CAPS } from '../subagentReplay';
import { InMemoryJobStore } from '~/stream/implementations/InMemoryJobStore';
import { GenerationJobManagerClass } from '~/stream/GenerationJobManager';
import { feedSubagentAggregator } from '~/agents/aggregation';

jest.spyOn(console, 'log').mockImplementation();

function update(phase: string, data: unknown, parentToolCallId = 'call-subagent') {
  return {
    event: GraphEvents.ON_SUBAGENT_UPDATE,
    data: {
      runId: 'root-run',
      parentRunId: 'root-run',
      subagentRunId: `run-${parentToolCallId}`,
      subagentType: 'researcher',
      subagentKind: 'agent',
      subagentAgentId: 'agent-1',
      parentToolCallId,
      depth: 1,
      ancestry: [],
      phase,
      data,
      timestamp: '2026-12-23T16:00:00.000Z',
    },
  } as unknown as ServerSentEvent;
}

const messageStep = (id: string, index: number) =>
  update('run_step', {
    id,
    runId: 'child',
    index,
    type: 'message_creation',
    stepDetails: { type: 'message_creation', message_creation: { message_id: id } },
    usage: null,
  });
const toolStep = (id: string, index: number, callId: string) =>
  update('run_step', {
    id,
    runId: 'child',
    index,
    type: 'tool_calls',
    stepDetails: {
      type: 'tool_calls',
      tool_calls: [{ id: callId, name: 'bash', args: '', type: 'tool_call' }],
    },
    usage: null,
  });
const toolDone = (id: string, index: number, callId: string) =>
  update('run_step_completed', {
    result: {
      id,
      index,
      type: 'tool_call',
      tool_call: { id: callId, name: 'bash', args: '{}', output: 'done', progress: 1 },
    },
  });
const thought = (id: string, think: string) =>
  update('reasoning_delta', { id, delta: { content: [{ type: 'think', think }] } });
const words = (id: string, text: string) =>
  update('message_delta', { id, delta: { content: [{ type: 'text', text }] } });

/** Two tool steps done, then a thought still being written: the state at the return. */
function subagentWork(): ServerSentEvent[] {
  const events: ServerSentEvent[] = [update('start', {})];
  for (const [step, call] of [
    ['tool-1', 'call-1'],
    ['tool-2', 'call-2'],
  ]) {
    const index = events.length;
    events.push(messageStep(`think-${step}`, index));
    for (const fragment of `I run ${step} now, `.split(' ')) {
      events.push(thought(`think-${step}`, `${fragment} `));
    }
    events.push(toolStep(step, index + 1, call), toolDone(step, index + 1, call));
  }
  events.push(messageStep('think-3', 40));
  for (const fragment of 'Lessons from both steps: the third one'.split(' ')) {
    events.push(thought('think-3', `${fragment} `));
  }
  events.push(messageStep('words-3', 41));
  for (const fragment of 'Partial answer'.split(' ')) {
    events.push(words('words-3', `${fragment} `));
  }
  return events;
}

/** The panel the client rebuilds: the same fold as the server aggregator. */
function panel(events: readonly unknown[]) {
  const aggregator = createContentAggregator();
  for (const event of events as Array<{ event?: unknown; data?: unknown }>) {
    if (event.event === GraphEvents.ON_SUBAGENT_UPDATE) {
      feedSubagentAggregator(aggregator, event.data as SubagentActivityUpdateEvent, () => {});
    }
  }
  return aggregator.contentParts;
}

describe('the updates of a subagent, kept for the stream resume', () => {
  let manager: GenerationJobManagerClass | undefined;

  afterEach(async () => {
    await manager?.destroy();
    manager = undefined;
  });

  it('rebuilds the steps and the thought in progress from the first word on resume', async () => {
    manager = new GenerationJobManagerClass();
    manager.configure({
      jobStore: new InMemoryJobStore({ ttlAfterComplete: 60000 }),
      eventTransport: new InMemoryEventTransport(),
      isRedis: false,
    });
    manager.initialize();
    const streamId = `subagent-resume-${Date.now()}`;
    await manager.createJob(streamId, 'user-1', streamId);
    const live = subagentWork();
    for (const event of live) {
      await manager.emitChunk(streamId, event);
    }

    const replayEvents = (await manager.getResumeState(streamId))?.replayEvents ?? [];

    expect(panel(replayEvents)).toEqual(panel(live));
    expect(JSON.stringify(panel(replayEvents))).toContain('Lessons from both steps: the third one');
    /** Consecutive fragments of one block are kept as one event. */
    expect(replayEvents.length).toBeLessThan(live.length / 2);
  });

  const caps = (overrides: Partial<SubagentReplayCaps>): SubagentReplayCaps => ({
    ...SUBAGENT_REPLAY_CAPS,
    ...overrides,
  });
  const phases = (events: ServerSentEvent[]) =>
    events.map((event) => (event as unknown as { data: { phase: string } }).data.phase);
  const appendAll = (events: ServerSentEvent[], limits: SubagentReplayCaps) =>
    events.reduce<ServerSentEvent[]>(
      (kept, event) => appendSubagentReplayEvent(kept, event, limits),
      [],
    );

  it('keeps no more events per subagent than its cap, but its closing events and the others', () => {
    const limits = caps({ maxEventsPerSubagent: 3 });
    const replayEvents = appendAll(
      [
        ...[1, 2, 3, 4].map((index) => messageStep(`step-${index}`, index)),
        toolDone('tool-1', 1, 'call-1'),
        update('start', {}, 'call-other'),
      ],
      limits,
    );

    expect(phases(replayEvents)).toEqual([
      'run_step',
      'run_step',
      'run_step',
      'run_step_completed',
      'start',
    ]);
  });

  it('keeps no more events per job than its cap, all subagents together', () => {
    const limits = caps({ maxEventsPerJob: 2 });
    const replayEvents = appendAll(
      [update('start', {}, 'call-a'), update('start', {}, 'call-b'), update('start', {}, 'call-c')],
      limits,
    );

    expect(replayEvents).toHaveLength(2);
  });

  it('keeps the head of a block longer than the cap rather than nothing', () => {
    const limits = caps({ maxMergedTextChars: 12 });
    const replayEvents = appendAll(
      [
        messageStep('think', 0),
        ...['First ', 'words, ', 'then more ', 'and more'].map((text) => thought('think', text)),
      ],
      limits,
    );

    expect(replayEvents).toHaveLength(2);
    expect(replayEvents[1]).toEqual(thought('think', 'First words,'));
  });

  it('stops keeping text past the text budget of the job', () => {
    const limits = caps({ maxTextCharsPerJob: 10 });
    const replayEvents = appendAll(
      [thought('a', '123456'), thought('a', '789012'), words('b', 'more')],
      limits,
    );

    expect(replayEvents).toEqual([thought('a', '1234567890')]);
  });

  it('keeps nothing that would take the list past its JSON budget, closing events included', () => {
    const start = update('start', {});
    const limits = caps({
      maxReplayJsonCharsPerJob: JSON.stringify([start]).length + 10,
      closingReserveJsonChars: 0,
    });
    const replayEvents = appendAll([start, toolDone('tool-1', 1, 'call-1')], limits);

    expect(replayEvents).toEqual([start]);
  });

  it('keeps room in the JSON budget for the closing events', () => {
    const start = update('start', {});
    const control = update('control', {});
    const stop = update('stop', {});
    const controlChars = JSON.stringify(control).length + 1;
    /** Without the reserve `control` fits and `stop`, which comes after, no longer does. */
    const limits = caps({
      maxReplayJsonCharsPerJob: JSON.stringify([start]).length + controlChars,
      closingReserveJsonChars: controlChars,
    });
    const replayEvents = appendAll([start, control, stop], limits);

    expect(phases(replayEvents)).toEqual(['start', 'stop']);
  });

  it('keeps the reserve for stop and error, not for tool outputs', () => {
    const start = update('start', {});
    const done = toolDone('tool-1', 1, 'call-1');
    const stop = update('stop', {});
    const doneChars = JSON.stringify(done).length + 1;
    /** A tool output allowed into the reserve would leave no room for the stop. */
    const limits = caps({
      maxReplayJsonCharsPerJob: JSON.stringify([start]).length + doneChars,
      closingReserveJsonChars: doneChars,
    });
    const replayEvents = appendAll([start, done, stop], limits);

    expect(phases(replayEvents)).toEqual(['start', 'stop']);
  });

  it('merges each subagent into its own block when two write in turn', () => {
    const a = (text: string) => thought('think-a', text);
    const b = (text: string) =>
      update(
        'reasoning_delta',
        {
          id: 'think-b',
          delta: { content: [{ type: 'think', think: text }] },
        },
        'call-b',
      );
    const replayEvents = appendAll([a('I '), b('Me '), a('run.'), b('too.')], SUBAGENT_REPLAY_CAPS);

    expect(replayEvents).toEqual([a('I run.'), b('Me too.')]);
  });

  it('keeps neither the numbered updates of a threaded subagent nor tool argument deltas', () => {
    const numbered = update('start', {}) as unknown as { event: string; data: object };
    const replayEvents = appendAll(
      [
        {
          ...numbered,
          data: { ...numbered.data, activitySequence: 0 },
        } as unknown as ServerSentEvent,
        update('run_step_delta', { id: 'tool-1', delta: { tool_calls: [{ args: '{"a"' }] } }),
      ],
      SUBAGENT_REPLAY_CAPS,
    );

    expect(replayEvents).toEqual([]);
  });

  it('leaves the list as it is for any other event', () => {
    const replayEvents: ServerSentEvent[] = [];
    const other = { event: 'on_run_step', data: { id: 'step' } } as unknown as ServerSentEvent;

    expect(appendSubagentReplayEvent(replayEvents, other)).toBe(replayEvents);
  });
});
