import { ContentTypes } from 'librechat-data-provider';
import type { SubagentUpdateEvent } from 'librechat-data-provider';
import {
  reduceSubagentProgress,
  rememberSubagentChildCalls,
  rememberedSubagentChildCalls,
  removeSubagentProgressAtoms,
} from '../../react/subagents/state';
import { SUBAGENT_LIVE_CONTENT_CAPS } from '../subagentLiveCaps';

const update = (overrides: Partial<SubagentUpdateEvent>): SubagentUpdateEvent => ({
  runId: 'root-run',
  subagentRunId: 'child-run',
  subagentType: 'web',
  subagentKind: 'agent',
  subagentAgentId: 'web',
  parentToolCallId: 'call-child',
  phase: 'message_delta',
  timestamp: '2026-12-24T13:59:00.000Z',
  ...overrides,
});

const reasoning = (index: number, text: string): SubagentUpdateEvent =>
  update({
    activityEventId: `think-${index}`,
    phase: 'reasoning_delta',
    data: { id: `step-think-${index}`, delta: { content: [{ type: 'think', think: text }] } },
  });

const toolCall = (index: number, output: string): SubagentUpdateEvent[] => [
  update({
    activityEventId: `tool-start-${index}`,
    phase: 'run_step',
    data: {
      id: `step-tool-${index}`,
      stepDetails: {
        type: 'tool_calls',
        tool_calls: [{ id: `call-${index}`, name: 'fetch_residentiel', args: { index } }],
      },
    },
  }),
  update({
    activityEventId: `tool-end-${index}`,
    phase: 'run_step_completed',
    data: {
      result: {
        type: 'tool_call',
        tool_call: { id: `call-${index}`, name: 'fetch_residentiel', output, progress: 1 },
      },
    },
  }),
];

describe('live activity of a subagent (Snotra)', () => {
  it('keeps every step of a child whose history passes the upstream 64 KiB and 100 parts', () => {
    const events = Array.from({ length: 80 }, (_, index) => [
      reasoning(index, `Pensée ${index}. `.repeat(20)),
      ...toolCall(index, 'p'.repeat(2_000)),
    ]).flat();

    const progress = reduceSubagentProgress(null, events);

    const toolIds = progress?.contentParts
      .filter((part) => part.type === ContentTypes.TOOL_CALL)
      .map((part) => (part as { tool_call: { id: string } }).tool_call.id);
    expect(toolIds).toHaveLength(80);
    expect(toolIds?.[0]).toBe('call-0');
    expect(progress?.contentParts[0]).toEqual(
      expect.objectContaining({ type: ContentTypes.THINK }),
    );
    expect(
      new TextEncoder().encode(JSON.stringify(progress?.contentParts)).byteLength,
    ).toBeGreaterThan(64 * 1024);
  });

  it('keeps a written answer of more than 60 KiB whole', () => {
    const answer = 'r'.repeat(96 * 1024);
    const progress = reduceSubagentProgress(null, toolCall(0, answer));

    const call = progress?.contentParts[0] as { tool_call: { output: string } };
    expect(call.tool_call.output).toBe(answer);
  });

  it('still bounds the live activity, by its named caps', () => {
    const { maxParts } = SUBAGENT_LIVE_CONTENT_CAPS;
    const events = Array.from({ length: maxParts + 5 }, (_, index) => toolCall(index, 'ok')).flat();

    const progress = reduceSubagentProgress(null, events);

    expect(progress?.contentParts).toHaveLength(maxParts);
    expect(progress?.aggregatorState.evictedToolCalls?.map((call) => call.id)).toEqual(
      Array.from({ length: 5 }, (_, index) => `call-${index}`),
    );
  });

  it('remembers as many calls that left the live view as the view itself holds', () => {
    const { maxEvictedToolCalls, maxParts } = SUBAGENT_LIVE_CONTENT_CAPS;
    expect(maxEvictedToolCalls).toBeGreaterThanOrEqual(maxParts);
    const key = 'evicted-message\u0000evicted-call\u00000';
    rememberSubagentChildCalls(
      key,
      Array.from({ length: maxEvictedToolCalls + 20 }, (_, index) => ({ id: `left-${index}` })),
    );
    const ids = new Set(['left-19', 'left-20', `left-${maxEvictedToolCalls + 19}`]);
    expect(rememberedSubagentChildCalls(key, ids).map((call) => call.id)).toEqual([
      'left-20',
      `left-${maxEvictedToolCalls + 19}`,
    ]);
    removeSubagentProgressAtoms(key);
  });
});
