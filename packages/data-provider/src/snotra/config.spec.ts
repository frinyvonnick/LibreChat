import {
  snotraConfigSchema,
  runFileReadLimitsSchema,
  RUN_FILE_READ_DEFAULT_MAX_BYTES,
  RUN_FILE_READ_DEFAULT_MAX_CELLS,
  RUN_FILE_READ_DEFAULT_MAX_LINES,
  RUN_FILE_READ_DEFAULT_MAX_OUTPUT_CHARS,
  toolApprovalUserMessagesSchema,
  TOOL_APPROVAL_USER_MESSAGE_DEFAULT_CHARACTERS_MAX,
} from './config';
import { configSchema } from '../config';

/** The fork's own settings live under one `snotra:` key of librechat.yaml, outside upstream's keys. */
describe('snotra key of librechat.yaml', () => {
  const base = { version: '1.3.19' };

  it('keeps the snotra key when the config is parsed', () => {
    const parsed = configSchema.parse({ ...base, snotra: {} });
    expect(parsed.snotra).toEqual({});
  });

  it('leaves the snotra key out when librechat.yaml has none', () => {
    expect(configSchema.parse(base).snotra).toBeUndefined();
  });

  it('refuses a key it does not know, so a typo never passes silently', () => {
    const result = snotraConfigSchema.safeParse({ unknownSetting: true });
    expect(result.success).toBe(false);
  });
});

/** `read_run_file` caps (feature read-run-file), under `snotra.runFiles.readLimits`. */
describe('snotra.runFiles.readLimits', () => {
  it('gives every cap its named default', () => {
    const parsed = snotraConfigSchema.parse({ runFiles: { readLimits: {} } });
    expect(parsed.runFiles?.readLimits).toEqual({
      maxBytes: RUN_FILE_READ_DEFAULT_MAX_BYTES,
      maxCells: RUN_FILE_READ_DEFAULT_MAX_CELLS,
      maxLines: RUN_FILE_READ_DEFAULT_MAX_LINES,
      maxOutputChars: RUN_FILE_READ_DEFAULT_MAX_OUTPUT_CHARS,
    });
  });

  it('gives the same defaults when librechat.yaml sets nothing', () => {
    expect(runFileReadLimitsSchema.parse({})).toEqual({
      maxBytes: 15_728_640,
      maxCells: 500,
      maxLines: 400,
      maxOutputChars: 60_000,
    });
  });

  it('keeps a configured cap', () => {
    const parsed = snotraConfigSchema.parse({ runFiles: { readLimits: { maxLines: 50 } } });
    expect(parsed.runFiles?.readLimits?.maxLines).toBe(50);
  });

  it('refuses an answer cap too small to hold the envelope', () => {
    const result = snotraConfigSchema.safeParse({
      runFiles: { readLimits: { maxOutputChars: 999 } },
    });
    expect(result.success).toBe(false);
  });

  it('refuses a misspelled cap', () => {
    const result = snotraConfigSchema.safeParse({ runFiles: { readLimits: { maxLine: 50 } } });
    expect(result.success).toBe(false);
  });
});

/** The bound of what a tool-approval hook reads of the user's request (feature hook-user-messages). */
describe('snotra.toolApprovalUserMessages', () => {
  it('gives the named default when librechat.yaml sets nothing', () => {
    expect(toolApprovalUserMessagesSchema.parse({})).toEqual({
      userMessageCharactersMax: TOOL_APPROVAL_USER_MESSAGE_DEFAULT_CHARACTERS_MAX,
    });
  });

  it('keeps a configured bound', () => {
    const parsed = snotraConfigSchema.parse({
      toolApprovalUserMessages: { userMessageCharactersMax: 40 },
    });
    expect(parsed.toolApprovalUserMessages).toEqual({ userMessageCharactersMax: 40 });
  });

  it('refuses a bound below one, and a count of messages it no longer reads', () => {
    expect(
      snotraConfigSchema.safeParse({ toolApprovalUserMessages: { userMessageCharactersMax: 0 } })
        .success,
    ).toBe(false);
    expect(
      snotraConfigSchema.safeParse({ toolApprovalUserMessages: { userMessagesMax: 3 } }).success,
    ).toBe(false);
  });
});

/** Feature live-file-write: agents whose `create_file` fills the attached file as it streams. */
describe('snotra.liveFileWrite', () => {
  it('keeps the agents it is given', () => {
    const parsed = snotraConfigSchema.parse({ liveFileWrite: { agentIds: ['agent_coder_leger'] } });
    expect(parsed.liveFileWrite).toEqual({ agentIds: ['agent_coder_leger'] });
  });

  it('refuses an empty list or an empty id, which would stream for nobody by mistake', () => {
    expect(snotraConfigSchema.safeParse({ liveFileWrite: { agentIds: [] } }).success).toBe(false);
    expect(snotraConfigSchema.safeParse({ liveFileWrite: { agentIds: [''] } }).success).toBe(false);
    expect(
      snotraConfigSchema.safeParse({ liveFileWrite: { agentIds: ['a'], extra: 1 } }).success,
    ).toBe(false);
  });
});

/** Feature live-gestures: an Actor's gestures start on the PC as it writes them. */
describe('snotra.liveGestures', () => {
  it('keeps the Actor agents, the MCP server and the request timeout', () => {
    const value = { agentIds: ['agent_acteur'], mcpServer: 'computer', requestTimeoutMs: 5000 };
    expect(snotraConfigSchema.parse({ liveGestures: value }).liveGestures).toEqual(value);
  });

  it('refuses no agent, no server, a timeout that is not a positive integer, or an unknown key', () => {
    const valid = { agentIds: ['a'], mcpServer: 'computer', requestTimeoutMs: 5000 };
    expect(snotraConfigSchema.safeParse({ liveGestures: { ...valid, agentIds: [] } }).success).toBe(
      false,
    );
    expect(
      snotraConfigSchema.safeParse({ liveGestures: { ...valid, mcpServer: '' } }).success,
    ).toBe(false);
    expect(
      snotraConfigSchema.safeParse({ liveGestures: { ...valid, requestTimeoutMs: 0 } }).success,
    ).toBe(false);
    expect(snotraConfigSchema.safeParse({ liveGestures: { ...valid, extra: 1 } }).success).toBe(
      false,
    );
  });
});
