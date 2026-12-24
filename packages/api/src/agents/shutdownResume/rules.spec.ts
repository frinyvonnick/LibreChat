import { SHUTDOWN_INTERRUPTED_TOOL_OUTPUT, SHUTDOWN_RESUME_INPUT } from 'librechat-data-provider';
import type { ShutdownResumeFacts } from './rules';
import { countConsecutiveResumes, decideShutdownResume, withInterruptedToolOutputs } from './rules';

const facts = (overrides: Partial<ShutdownResumeFacts> = {}): ShutdownResumeFacts => ({
  ageMs: 1_000,
  maxAgeMs: 1_800_000,
  savedAgent: true,
  otherGenerationActive: false,
  backgroundToolPending: false,
  latestMessageId: 'reply-1',
  resumeFrom: { messageId: 'reply-1', isCreatedByUser: false, unfinished: true },
  consecutiveResumes: 0,
  maxConsecutive: 1,
  ...overrides,
});

describe('decideShutdownResume', () => {
  it('resumes a cut reply that is still the last message', () => {
    expect(decideShutdownResume(facts())).toEqual({ resume: true });
    expect(
      decideShutdownResume(
        facts({
          latestMessageId: 'user-1',
          resumeFrom: { messageId: 'user-1', isCreatedByUser: true },
        }),
      ),
    ).toEqual({ resume: true });
  });

  it.each([
    ['too old', { ageMs: 1_800_001 }, 'CUT_TOO_OLD'],
    ['no saved agent', { savedAgent: false }, 'NO_SAVED_AGENT'],
    ['another generation runs', { otherGenerationActive: true }, 'OTHER_GENERATION_ACTIVE'],
    ['a background command waits', { backgroundToolPending: true }, 'BACKGROUND_COMMAND_PENDING'],
    ['nothing was saved', { resumeFrom: undefined }, 'NOTHING_SAVED'],
    ['the person wrote since', { latestMessageId: 'user-2' }, 'CONVERSATION_MOVED_ON'],
    [
      'the reply was finished',
      { resumeFrom: { messageId: 'reply-1', isCreatedByUser: false, unfinished: false } },
      'REPLY_FINISHED',
    ],
    ['already resumed in a row', { consecutiveResumes: 1 }, 'ALREADY_RESUMED'],
  ])('drops the resume when %s, with a fixed code', (_label, overrides, reason) => {
    expect(decideShutdownResume(facts(overrides as Partial<ShutdownResumeFacts>))).toEqual({
      resume: false,
      reason,
    });
  });
});

describe('countConsecutiveResumes', () => {
  const byId = new Map(
    [
      { messageId: 'user-1', parentMessageId: 'root', isCreatedByUser: true, text: 'Go' },
      { messageId: 'reply-1', parentMessageId: 'user-1', isCreatedByUser: false },
      {
        messageId: 'user-2',
        parentMessageId: 'reply-1',
        isCreatedByUser: true,
        text: SHUTDOWN_RESUME_INPUT,
      },
      { messageId: 'reply-2', parentMessageId: 'user-2', isCreatedByUser: false },
      {
        messageId: 'user-3',
        parentMessageId: 'reply-2',
        isCreatedByUser: true,
        text: SHUTDOWN_RESUME_INPUT,
      },
    ].map((item) => [item.messageId, item]),
  );

  it('counts the resume messages in a row, from the cut turn upward', () => {
    expect(countConsecutiveResumes(byId, 'user-3')).toBe(2);
    expect(countConsecutiveResumes(byId, 'user-2')).toBe(1);
    expect(countConsecutiveResumes(byId, 'user-1')).toBe(0);
    expect(countConsecutiveResumes(byId, 'missing')).toBe(0);
  });
});

describe('withInterruptedToolOutputs', () => {
  it('writes the cut output into named tool calls without a result only', () => {
    const content = [
      { type: 'text', text: 'Hi' },
      { type: 'tool_call', tool_call: { id: 'a', name: 'bash', args: '{}', output: 'done' } },
      { type: 'tool_call', tool_call: { id: 'b', name: 'bash', args: '{}' } },
      { type: 'tool_call', tool_call: { id: 'c', name: 'bash', args: '{}', output: null } },
      { type: 'tool_call', tool_call: { id: 'd', name: '', args: '{}' } },
    ];

    const result = withInterruptedToolOutputs(content);

    expect(result.changed).toBe(true);
    expect(
      result.content.map(
        (part) => (part as { tool_call?: { output?: unknown } }).tool_call?.output ?? null,
      ),
    ).toEqual([
      null,
      'done',
      SHUTDOWN_INTERRUPTED_TOOL_OUTPUT,
      SHUTDOWN_INTERRUPTED_TOOL_OUTPUT,
      null,
    ]);
    expect(content[2]).toEqual({
      type: 'tool_call',
      tool_call: { id: 'b', name: 'bash', args: '{}' },
    });
  });

  it('reports no change when every call has its result', () => {
    expect(withInterruptedToolOutputs([{ type: 'text', text: 'x' }])).toEqual({
      content: [{ type: 'text', text: 'x' }],
      changed: false,
    });
    expect(withInterruptedToolOutputs(undefined)).toEqual({ content: [], changed: false });
  });
});
