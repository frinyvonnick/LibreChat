/**
 * Fork (snotra): a subagent's updates are kept for the stream resume, so a panel reopened after
 * leaving the conversation (or a reload) rebuilds every step and the thought in progress from its
 * first word, instead of starting with what arrives after the return.
 */
import { GraphEvents, createContentAggregator } from '@librechat/agents';
import type { SubagentActivityUpdateEvent } from '~/agents/subagentActivity';
import type { ServerSentEvent } from '~/types';
import { InMemoryEventTransport } from '~/stream/implementations/InMemoryEventTransport';
import { InMemoryJobStore } from '~/stream/implementations/InMemoryJobStore';
import { GenerationJobManagerClass } from '~/stream/GenerationJobManager';
import { feedSubagentAggregator } from '~/agents/aggregation';
import { appendSubagentReplayEvent } from '../subagentReplay';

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

  it('keeps no more events per subagent than its cap, and the other subagents still', () => {
    let replayEvents: ServerSentEvent[] = [];
    const caps = { maxEventsPerSubagent: 3, maxMergedTextChars: 1000 };
    for (const index of [1, 2, 3, 4]) {
      replayEvents = appendSubagentReplayEvent(
        replayEvents,
        messageStep(`step-${index}`, index),
        caps,
      );
    }
    replayEvents = appendSubagentReplayEvent(replayEvents, update('start', {}, 'call-other'), caps);

    expect(
      replayEvents.map((event) => (event as unknown as { data: { phase: string } }).data.phase),
    ).toEqual(['run_step', 'run_step', 'run_step', 'start']);
  });

  it('keeps the head of a block longer than the cap rather than nothing', () => {
    let replayEvents: ServerSentEvent[] = [messageStep('think', 0)];
    const caps = { maxEventsPerSubagent: 10, maxMergedTextChars: 12 };
    for (const fragment of ['First ', 'words, ', 'then more ', 'and more']) {
      replayEvents = appendSubagentReplayEvent(replayEvents, thought('think', fragment), caps);
    }

    expect(replayEvents).toHaveLength(2);
    expect(replayEvents[1]).toEqual(thought('think', 'First words, '));
  });

  it('leaves the list as it is for any other event', () => {
    const replayEvents: ServerSentEvent[] = [];
    const caps = { maxEventsPerSubagent: 10, maxMergedTextChars: 100 };
    const other = { event: 'on_run_step', data: { id: 'step' } } as unknown as ServerSentEvent;

    expect(appendSubagentReplayEvent(replayEvents, other, caps)).toBe(replayEvents);
  });
});
