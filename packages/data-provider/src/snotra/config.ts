import { z } from 'zod';
import { shutdownResumeConfigSchema } from './shutdownResume';
import { statefulCodeConfigSchema } from './statefulCode';
import { snotraShutdownSchema } from './shutdown';
import { goalConfigSchema } from './goal-config';

/**
 * Fork (snotra): the fork's own settings, under the `snotra:` key of librechat.yaml.
 *
 * Every setting the fork adds lives here, never in upstream's schema: an upgrade then meets one
 * line in `configSchema` instead of a block in each upstream section. Each feature adds its own
 * key to this object. Strict, so a misspelled key fails at load instead of being dropped.
 * Read on the server from `appConfig.config.snotra`; librechat.yaml alone sets it.
 */
/** Feature read-run-file: bytes `read_run_file` reads from storage at most, 15 MiB. */
export const RUN_FILE_READ_DEFAULT_MAX_BYTES = 15_728_640;
/** Feature read-run-file: non-empty spreadsheet cells returned at most. */
export const RUN_FILE_READ_DEFAULT_MAX_CELLS = 500;
/** Feature read-run-file: text lines returned at most. */
export const RUN_FILE_READ_DEFAULT_MAX_LINES = 400;
/** Feature read-run-file: characters of the whole answer at most, its envelope included. */
export const RUN_FILE_READ_DEFAULT_MAX_OUTPUT_CHARS = 60_000;
/** The highest `maxBytes` an install may set, 100 MiB. */
const RUN_FILE_READ_MAX_BYTES_CEILING = 104_857_600;
/** The highest `maxCells` and `maxLines` an install may set. */
const RUN_FILE_READ_ITEMS_CEILING = 10_000;
/** The answer envelope alone takes a few hundred characters: below this, nothing fits. */
const RUN_FILE_READ_MIN_OUTPUT_CHARS = 1_000;
/** The highest `maxOutputChars` an install may set. */
const RUN_FILE_READ_MAX_OUTPUT_CHARS_CEILING = 1_000_000;

/** `snotra.runFiles.readLimits`: the caps of `read_run_file`, each with its named default. */
export const runFileReadLimitsSchema = z
  .object({
    maxBytes: z
      .number()
      .int()
      .min(1)
      .max(RUN_FILE_READ_MAX_BYTES_CEILING)
      .default(RUN_FILE_READ_DEFAULT_MAX_BYTES),
    maxCells: z
      .number()
      .int()
      .min(1)
      .max(RUN_FILE_READ_ITEMS_CEILING)
      .default(RUN_FILE_READ_DEFAULT_MAX_CELLS),
    maxLines: z
      .number()
      .int()
      .min(1)
      .max(RUN_FILE_READ_ITEMS_CEILING)
      .default(RUN_FILE_READ_DEFAULT_MAX_LINES),
    maxOutputChars: z
      .number()
      .int()
      .min(RUN_FILE_READ_MIN_OUTPUT_CHARS)
      .max(RUN_FILE_READ_MAX_OUTPUT_CHARS_CEILING)
      .default(RUN_FILE_READ_DEFAULT_MAX_OUTPUT_CHARS),
  })
  .strict();

export type TRunFileReadLimits = z.infer<typeof runFileReadLimitsSchema>;

/** `snotra.runFiles`: the files agents share during a run. */
export const snotraRunFilesSchema = z
  .object({ readLimits: runFileReadLimitsSchema.optional() })
  .strict();

/** Feature agent-budget: the longest subagent time limit an install may set, one day. */
const SUBAGENT_TIME_LIMIT_MAX_SECONDS = 86_400;

/**
 * `snotra.agentBudget`: an agent at the end of its budget answers instead of failing (SDK fork
 * from `v4.2.31-snotra.2`). `finalAnswerAtLimit` makes the last model call of every agent go out
 * without tools; `subagentTimeLimitSeconds` stops a subagent past that time the same way.
 */
export const agentBudgetConfigSchema = z
  .object({
    finalAnswerAtLimit: z.boolean().optional(),
    subagentTimeLimitSeconds: z
      .number()
      .int()
      .min(1)
      .max(SUBAGENT_TIME_LIMIT_MAX_SECONDS)
      .optional(),
  })
  .strict();

export type TAgentBudgetConfig = z.infer<typeof agentBudgetConfigSchema>;

/** Feature hook-user-messages: characters kept of the user's request, its end kept, at most. */
export const TOOL_APPROVAL_USER_MESSAGE_DEFAULT_CHARACTERS_MAX = 4_000;
/** The highest `userMessageCharactersMax` an install may set. */
const TOOL_APPROVAL_USER_MESSAGE_CHARACTERS_CEILING = 100_000;

/**
 * `snotra.toolApprovalUserMessages`: what a tool-approval hook reads of the request the user typed
 * this turn (`ToolApprovalHookContext.userMessages`), so a hook can judge a call against it: the
 * request cut to its last `userMessageCharactersMax` characters, and marked when cut.
 */
export const toolApprovalUserMessagesSchema = z
  .object({
    userMessageCharactersMax: z
      .number()
      .int()
      .min(1)
      .max(TOOL_APPROVAL_USER_MESSAGE_CHARACTERS_CEILING)
      .default(TOOL_APPROVAL_USER_MESSAGE_DEFAULT_CHARACTERS_MAX),
  })
  .strict();

export type TToolApprovalUserMessages = z.infer<typeof toolApprovalUserMessagesSchema>;

/** Feature tool-approval-auto-mode: how long the SDK waits for the judge before keeping the card. */
export const TOOL_APPROVAL_AUTO_MODE_DEFAULT_ARBITER_TIMEOUT_MS = 10_000;

/**
 * Feature tool-approval-auto-mode: how much of the conversation goes to the judge. The latest
 * answers to `ask_user_question` and the latest earlier turns the person typed, each text cut to
 * `messageCharactersMax` code points, its end kept.
 */
export const TOOL_APPROVAL_AUTO_MODE_DEFAULT_CONVERSATION = {
  answersMax: 6,
  earlierUserMessagesMax: 6,
  messageCharactersMax: 2_000,
} as const;

export const toolApprovalAutoModeConversationSchema = z
  .object({
    answersMax: z
      .number()
      .int()
      .nonnegative()
      .default(TOOL_APPROVAL_AUTO_MODE_DEFAULT_CONVERSATION.answersMax),
    earlierUserMessagesMax: z
      .number()
      .int()
      .nonnegative()
      .default(TOOL_APPROVAL_AUTO_MODE_DEFAULT_CONVERSATION.earlierUserMessagesMax),
    messageCharactersMax: z
      .number()
      .int()
      .positive()
      .default(TOOL_APPROVAL_AUTO_MODE_DEFAULT_CONVERSATION.messageCharactersMax),
  })
  .strict();

export type TToolApprovalAutoModeConversation = z.infer<
  typeof toolApprovalAutoModeConversationSchema
>;

/**
 * A `humanOnly` pattern as the approval matchers read it (`packages/api/src/agents/hitl/policy.ts`):
 * `mcp:<server>:<tool>`, both parts set, the tool the last `:` segment; or a plain tool glob with no
 * `:`. Anything else would match no tool and drop the floor without a word.
 */
const TOOL_APPROVAL_HUMAN_ONLY_PATTERN = /^(?:mcp:.+:[^:]+|[^:]+)$/;

/**
 * `snotra.toolApprovalAutoMode`: a judge module (`module`, built with `options`) decides each ask
 * before a card shows (`packages/api/src/snotra/toolApprovalAutoMode.ts`); the `humanOnly`
 * patterns always keep a card, without the judge.
 */
export const toolApprovalAutoModeSchema = z
  .object({
    enabled: z.boolean().default(false),
    module: z.string().min(1),
    options: z.record(z.string(), z.unknown()).optional(),
    humanOnly: z
      .array(
        z.string().regex(TOOL_APPROVAL_HUMAN_ONLY_PATTERN, {
          message: 'humanOnly: write mcp:<server>:<tool> or a tool name glob',
        }),
      )
      .default([]),
    arbiterTimeoutMs: z
      .number()
      .int()
      .positive()
      .default(TOOL_APPROVAL_AUTO_MODE_DEFAULT_ARBITER_TIMEOUT_MS),
    conversation: toolApprovalAutoModeConversationSchema.optional(),
  })
  .strict();

export type TToolApprovalAutoMode = z.infer<typeof toolApprovalAutoModeSchema>;

/**
 * `snotra.liveFileWrite`: the agents whose `create_file` fills the file of the attached machine
 * while the model streams it, so the person sees the code arrive in their editor
 * (`packages/api/src/snotra/liveFileWrite.ts`).
 */
export const liveFileWriteConfigSchema = z
  .object({ agentIds: z.array(z.string().min(1)).min(1) })
  .strict();

export type TLiveFileWriteConfig = z.infer<typeof liveFileWriteConfigSchema>;

/**
 * `snotra.gitPush`: the agents whose `git_push` argument reaches the Snotra executor, which pushes
 * the commit tested in the sandbox to a `sre/<topic>` branch, or to `main` for production
 * (`packages/api/src/snotra/gitPush.ts`). Any other agent's `git_push` is dropped.
 */
export const gitPushConfigSchema = z
  .object({ agentIds: z.array(z.string().min(1)).min(1) })
  .strict();

export type TGitPushConfig = z.infer<typeof gitPushConfigSchema>;

/**
 * `snotra.liveGestures`: the Actor agents whose `act` gestures start on the PC as they stream,
 * sent to `act_stream` of the MCP server `mcpServer` (`packages/api/src/snotra/liveGestures.ts`).
 */
export const liveGesturesConfigSchema = z
  .object({
    agentIds: z.array(z.string().min(1)).min(1),
    mcpServer: z.string().min(1),
    requestTimeoutMs: z.number().int().positive(),
  })
  .strict();

export type TLiveGesturesConfig = z.infer<typeof liveGesturesConfigSchema>;

/**
 * Feature tool-loop-guard: identical results in a row after which the same call is answered
 * without running the tool. One re-check is fair; the third identical call is the one blocked, as
 * the harnesses that measured it do (OpenRouter doom-loop detection, Pydantic AI detect-loops:
 * block at 3) and as MAST and DeLoop advise for Qwen agents (29/12: 19 identical calls in 60 s).
 * A poll that waits between its reads is never counted (repeat window below).
 */
export const TOOL_LOOP_DEFAULT_IDENTICAL_RESULTS_BEFORE_REDIRECT = 2;
/**
 * Identical calls in a row past which the run stops: the sixth, as in OpenRouter's ladder. It
 * leaves the model three redirects to change course after the two runs; the run of 29/12 would
 * have stopped at its sixth call, not its nineteenth.
 */
export const TOOL_LOOP_DEFAULT_IDENTICAL_CALLS_BEFORE_STOP = 5;
/**
 * Identical results count as a loop only when each comes less than this after the previous one.
 * The loop of 29/12 called every 3 s; a poll that waits 20 s or more between reads (a deployment
 * status) is never redirected.
 */
export const TOOL_LOOP_DEFAULT_REPEAT_WINDOW_MILLISECONDS = 20_000;
/** The longest window an install may set, one hour. */
const TOOL_LOOP_REPEAT_WINDOW_CEILING_MILLISECONDS = 3_600_000;
/** Characters of the last result the redirect repeats to the model, at most. */
export const TOOL_LOOP_DEFAULT_LAST_RESULT_CHARACTERS_MAX = 2_000;
/** The highest threshold an install may set. */
const TOOL_LOOP_THRESHOLD_CEILING = 1_000;
/** The highest `lastResultCharactersMax` an install may set. */
const TOOL_LOOP_LAST_RESULT_CHARACTERS_CEILING = 100_000;

/**
 * `snotra.toolLoopGuard`: the same tool called again and again with the same arguments
 * (`packages/api/src/snotra/toolLoopGuard.ts`). The stop threshold must exceed the redirect one.
 */
export const toolLoopGuardConfigSchema = z
  .object({
    identicalResultsBeforeRedirect: z
      .number()
      .int()
      .min(1)
      .max(TOOL_LOOP_THRESHOLD_CEILING)
      .default(TOOL_LOOP_DEFAULT_IDENTICAL_RESULTS_BEFORE_REDIRECT),
    identicalCallsBeforeStop: z
      .number()
      .int()
      .min(2)
      .max(TOOL_LOOP_THRESHOLD_CEILING)
      .default(TOOL_LOOP_DEFAULT_IDENTICAL_CALLS_BEFORE_STOP),
    repeatWindowMilliseconds: z
      .number()
      .int()
      .min(1)
      .max(TOOL_LOOP_REPEAT_WINDOW_CEILING_MILLISECONDS)
      .default(TOOL_LOOP_DEFAULT_REPEAT_WINDOW_MILLISECONDS),
    lastResultCharactersMax: z
      .number()
      .int()
      .min(1)
      .max(TOOL_LOOP_LAST_RESULT_CHARACTERS_CEILING)
      .default(TOOL_LOOP_DEFAULT_LAST_RESULT_CHARACTERS_MAX),
  })
  .strict()
  .refine((guard) => guard.identicalCallsBeforeStop > guard.identicalResultsBeforeRedirect, {
    message: 'identicalCallsBeforeStop must exceed identicalResultsBeforeRedirect',
    path: ['identicalCallsBeforeStop'],
  });

export type TToolLoopGuardConfig = z.infer<typeof toolLoopGuardConfigSchema>;

export const snotraConfigSchema = z
  .object({
    /** An agent at the end of its budget answers: `agentBudgetConfigSchema`. */
    agentBudget: agentBudgetConfigSchema.optional(),
    /** `/goal`: `goal-config.ts`. */
    goal: goalConfigSchema.optional(),
    /** Agents whose `git_push` reaches the executor: `gitPushConfigSchema`. */
    gitPush: gitPushConfigSchema.optional(),
    /** Agents whose files fill as they stream: `liveFileWriteConfigSchema`. */
    liveFileWrite: liveFileWriteConfigSchema.optional(),
    /** Actor gestures that start as they stream: `liveGesturesConfigSchema`. */
    liveGestures: liveGesturesConfigSchema.optional(),
    runFiles: snotraRunFilesSchema.optional(),
    shutdown: snotraShutdownSchema.optional(),
    /** Resume a reply cut by an update: `shutdownResume.ts`. */
    shutdownResume: shutdownResumeConfigSchema.optional(),
    /** Agents that may keep a workspace in `agent-user`: `statefulCode.ts`. */
    statefulCode: statefulCodeConfigSchema.optional(),
    /** What a tool-approval hook reads of the user's messages: `toolApprovalUserMessagesSchema`. */
    toolApprovalUserMessages: toolApprovalUserMessagesSchema.optional(),
    /** A judge decides approval asks before a card: `toolApprovalAutoModeSchema`. */
    toolApprovalAutoMode: toolApprovalAutoModeSchema.optional(),
    /** The same call again and again: `toolLoopGuardConfigSchema`. */
    toolLoopGuard: toolLoopGuardConfigSchema.optional(),
  })
  .strict();

export type TSnotraConfig = z.infer<typeof snotraConfigSchema>;
