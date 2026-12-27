import { z } from 'zod';
import { shutdownResumeConfigSchema } from './shutdownResume';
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

export const snotraConfigSchema = z
  .object({
    /** An agent at the end of its budget answers: `agentBudgetConfigSchema`. */
    agentBudget: agentBudgetConfigSchema.optional(),
    /** `/goal`: `goal-config.ts`. */
    goal: goalConfigSchema.optional(),
    /** Agents whose files fill as they stream: `liveFileWriteConfigSchema`. */
    liveFileWrite: liveFileWriteConfigSchema.optional(),
    /** Actor gestures that start as they stream: `liveGesturesConfigSchema`. */
    liveGestures: liveGesturesConfigSchema.optional(),
    runFiles: snotraRunFilesSchema.optional(),
    shutdown: snotraShutdownSchema.optional(),
    /** Resume a reply cut by an update: `shutdownResume.ts`. */
    shutdownResume: shutdownResumeConfigSchema.optional(),
    /** What a tool-approval hook reads of the user's messages: `toolApprovalUserMessagesSchema`. */
    toolApprovalUserMessages: toolApprovalUserMessagesSchema.optional(),
  })
  .strict();

export type TSnotraConfig = z.infer<typeof snotraConfigSchema>;
