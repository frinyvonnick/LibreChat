import {
  snotraConfigSchema,
  runFileReadLimitsSchema,
  RUN_FILE_READ_DEFAULT_MAX_BYTES,
  RUN_FILE_READ_DEFAULT_MAX_CELLS,
  RUN_FILE_READ_DEFAULT_MAX_LINES,
  RUN_FILE_READ_DEFAULT_MAX_OUTPUT_CHARS,
  toolApprovalUserMessagesSchema,
  TOOL_APPROVAL_USER_MESSAGE_DEFAULT_CHARACTERS_MAX,
  TOOL_APPROVAL_AUTO_MODE_DEFAULT_ARBITER_TIMEOUT_MS,
  TOOL_APPROVAL_AUTO_MODE_DEFAULT_CONVERSATION,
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

/** Feature sre-git-push: the agents whose git_push reaches the executor. */
describe('snotra.gitPush', () => {
  it('keeps the agents it is given', () => {
    const parsed = snotraConfigSchema.parse({ gitPush: { agentIds: ['agent_sre'] } });
    expect(parsed.gitPush).toEqual({ agentIds: ['agent_sre'] });
  });

  it('refuses an empty list, an empty id or an unknown key', () => {
    expect(snotraConfigSchema.safeParse({ gitPush: { agentIds: [] } }).success).toBe(false);
    expect(snotraConfigSchema.safeParse({ gitPush: { agentIds: [''] } }).success).toBe(false);
    expect(
      snotraConfigSchema.safeParse({ gitPush: { agentIds: ['a'], branches: ['dev'] } }).success,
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

/** The judge that decides approval asks before a card (feature tool-approval-auto-mode). */
describe('snotra.toolApprovalAutoMode', () => {
  const base = { version: '1.3.19' };

  it('stays off with no human-only pattern and the named timeout when only the module is set', () => {
    const parsed = configSchema.parse({
      ...base,
      snotra: { toolApprovalAutoMode: { module: './auto-mode/arbiter.mjs' } },
    });
    expect(parsed.snotra?.toolApprovalAutoMode).toEqual({
      enabled: false,
      module: './auto-mode/arbiter.mjs',
      humanOnly: [],
      arbiterTimeoutMs: TOOL_APPROVAL_AUTO_MODE_DEFAULT_ARBITER_TIMEOUT_MS,
    });
  });

  it('keeps the switch, the judge options and the human-only patterns', () => {
    const parsed = snotraConfigSchema.parse({
      toolApprovalAutoMode: {
        enabled: true,
        module: './auto-mode/arbiter.mjs',
        options: { url: 'http://box:8080' },
        humanOnly: ['mcp:*:get_env_values'],
        arbiterTimeoutMs: 9000,
      },
    });
    expect(parsed.toolApprovalAutoMode?.humanOnly).toEqual(['mcp:*:get_env_values']);
    expect(parsed.toolApprovalAutoMode?.options).toEqual({ url: 'http://box:8080' });
  });

  it('bounds what the judge reads of the conversation with named defaults', () => {
    const parsed = snotraConfigSchema.parse({
      toolApprovalAutoMode: { module: './auto-mode/arbiter.mjs', conversation: {} },
    });
    expect(parsed.toolApprovalAutoMode?.conversation).toEqual(
      TOOL_APPROVAL_AUTO_MODE_DEFAULT_CONVERSATION,
    );
    expect(() =>
      snotraConfigSchema.parse({
        toolApprovalAutoMode: {
          module: './auto-mode/arbiter.mjs',
          conversation: { messageCharactersMax: 0 },
        },
      }),
    ).toThrow();
    expect(() =>
      snotraConfigSchema.parse({
        toolApprovalAutoMode: { module: './auto-mode/arbiter.mjs', conversation: { turns: 3 } },
      }),
    ).toThrow();
  });

  it('refuses a humanOnly pattern that would match nothing', () => {
    for (const pattern of [
      'mcp:get_env_values',
      'mcp::get_env_values',
      'mcp:coolify:',
      'coolify:get_env_values',
    ]) {
      expect(() =>
        snotraConfigSchema.parse({ toolApprovalAutoMode: { module: 'x', humanOnly: [pattern] } }),
      ).toThrow();
    }
    expect(
      snotraConfigSchema.parse({
        toolApprovalAutoMode: { module: 'x', humanOnly: ['mcp:*:get_env_values', 'bash_tool'] },
      }).toolApprovalAutoMode?.humanOnly,
    ).toEqual(['mcp:*:get_env_values', 'bash_tool']);
  });

  it('refuses an unknown key or a missing module', () => {
    expect(() =>
      snotraConfigSchema.parse({ toolApprovalAutoMode: { module: 'x', judge: 'y' } }),
    ).toThrow();
    expect(() => snotraConfigSchema.parse({ toolApprovalAutoMode: { enabled: true } })).toThrow();
  });
});
