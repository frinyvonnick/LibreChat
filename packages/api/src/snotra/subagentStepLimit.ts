/**
 * Fork (snotra) subagent-step-limit-recovery: a subagent cut by its step limit hands its work to
 * its parent.
 *
 * When a child graph reaches its `recursionLimit`, the SDK catches the error and returns to the
 * parent only `Subagent error: Recursion limit of N reached…`: the child's text, its files and
 * the reports of its own copies are dropped. The run already streams every child update to its
 * `ON_SUBAGENT_UPDATE` handler, keyed by the parent's `subagent` call, before the SDK returns that
 * failure. This module folds those updates per call and, through a `PostToolUse` hook on the
 * `subagent` tool, replaces the failure with what the child had produced, worded for a model:
 * the SDK's text names `recursionLimit` and a LangChain page, which a parent read as an outage.
 * The result keeps no bound of its own: the SDK bounds every tool result (`maxToolResultChars`)
 * by cutting its end, so the parts are ordered from the most needed to the least.
 */
import { logger } from '@librechat/data-schemas';
import { ContentTypes } from 'librechat-data-provider';
import { Constants, GraphEvents, createContentAggregator } from '@librechat/agents';
import type { HookCallback, SubagentUpdateEvent } from '@librechat/agents';
import { CREATE_FILE_TOOL_NAME, EDIT_FILE_TOOL_NAME } from '~/agents/tools';
import { PUBLISH_ARTIFACT_TOOL } from '~/agents/files/runtime';

type ContentAggregator = ReturnType<typeof createContentAggregator>;
type AggregateInput = Parameters<ContentAggregator['aggregateContent']>[0];

/** What the SDK writes when a child graph reaches its step limit (LangGraph's message). */
const STEP_LIMIT_FAILURE = /^Subagent error: Recursion limit of (\d+) reached/;

/** Tools whose `path` argument names a file the child wrote. */
const FILE_WRITING_TOOLS = new Set([CREATE_FILE_TOOL_NAME, EDIT_FILE_TOOL_NAME]);

/** The child update phases that carry content, mapped to the event the aggregator reads. */
function contentEvent(update: SubagentUpdateEvent): GraphEvents | null {
  switch (update.phase) {
    case 'run_step':
      // Tool-execute batch requests share this phase but are not run steps.
      return (update.data as { stepDetails?: unknown } | undefined)?.stepDetails != null
        ? GraphEvents.ON_RUN_STEP
        : null;
    case 'run_step_delta':
      return GraphEvents.ON_RUN_STEP_DELTA;
    case 'run_step_completed':
      return GraphEvents.ON_RUN_STEP_COMPLETED;
    case 'message_delta':
      return GraphEvents.ON_MESSAGE_DELTA;
    default:
      return null;
  }
}

/**
 * The number of steps named by a `subagent` step-limit failure, or `null` for any other result.
 * The SDK hands the failure back as the call's text, so the text is all there is to read.
 */
export function readSubagentStepLimit(output: unknown): number | null {
  if (typeof output !== 'string') {
    return null;
  }
  const steps = STEP_LIMIT_FAILURE.exec(output)?.[1];
  return steps == null ? null : Number(steps);
}

export interface StepLimitWork {
  /** The child's step limit, as the SDK counted it. */
  steps: number;
  lastText: string | null;
  /** Files whose writing call came back without an error. */
  files: string[];
  /** Files it called a tool to write, but whose call failed or was cut before it ran. */
  attemptedFiles: string[];
  /**
   * The content of the last file the child sent whole (`create_file`), and whether that call came
   * back without an error. The parent cannot read the file otherwise: a child's output stays
   * private to it until the child publishes it.
   */
  answerFile: { path: string; content: string; confirmed: boolean } | null;
  /**
   * File-writing calls whose arguments could not be read. When the SDK's queue of child updates
   * overflows it drops the low-priority ones first, argument deltas among them, so the last
   * calls can reach the parent cut short.
   */
  unreadableFileCalls: number;
  copyReports: string[];
}

/**
 * The result the parent reads in place of the bare failure. The cut comes first and the reports
 * of the child's copies last: the SDK bounds a tool result by cutting its end, so what is cut
 * first is the longest and least needed part.
 */
export function buildStepLimitReport(work: StepLimitWork): string {
  const lines = [
    `Subagent stopped: it used all ${work.steps} of its steps before returning its final answer.`,
    'This is not a crash and not an outage: its work so far is below.',
    'Answer from it, and do not relaunch the same task unchanged: it would stop at the same limit. If something is missing, delegate only that part.',
    '',
  ];
  if (work.files.length > 0) {
    lines.push('Files it wrote:', ...work.files.map((file) => `- ${file}`));
    lines.push('They are in its own workspace: you may not be able to open them from here.');
  } else {
    lines.push('No file written by it was seen.');
  }
  if (work.attemptedFiles.length > 0) {
    lines.push(
      'Files it tried to write, without a call that succeeded (it failed or was cut before it ran):',
      ...work.attemptedFiles.map((file) => `- ${file}`),
    );
  }
  if (work.unreadableFileCalls > 0) {
    lines.push(
      work.unreadableFileCalls === 1
        ? '1 file-writing call could not be read: its arguments reached the parent incomplete.'
        : `${work.unreadableFileCalls} file-writing calls could not be read: their arguments reached the parent incomplete.`,
    );
  }
  lines.push('');
  if (work.lastText != null) {
    lines.push('The last text it wrote:', work.lastText);
  } else {
    lines.push('It wrote no text before the cut.');
  }
  if (work.answerFile != null) {
    const status = work.answerFile.confirmed
      ? 'as its last create_file call wrote it'
      : 'as its last create_file call sent it; this file may never have been written, the call failed or was cut before it ran';
    lines.push(
      '',
      `The content of ${work.answerFile.path}, ${status} (later edits are not applied, and you cannot open this file yourself):`,
      work.answerFile.content,
    );
  }
  work.copyReports.forEach((report, index) => {
    lines.push('', `Report of its copy or subagent ${index + 1}:`, report);
  });
  return lines.join('\n');
}

function parseArgs(args: unknown): Record<string, unknown> | null {
  if (args != null && typeof args === 'object' && !Array.isArray(args)) {
    return args as Record<string, unknown>;
  }
  if (typeof args !== 'string') {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(args);
    return parsed != null && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function publishedFilename(output: unknown): string | null {
  const parsed = parseArgs(output);
  return typeof parsed?.filename === 'string' && parsed.filename !== '' ? parsed.filename : null;
}

/**
 * Whether a tool call came back without an error. The SDK writes a failed call's result as
 * `Error: …`, and a call cut before it ran has no result at all.
 */
function succeeded(output: unknown): boolean {
  return typeof output === 'string' && !output.startsWith('Error: ');
}

function addOnce(list: string[], value: string): void {
  if (!list.includes(value)) {
    list.push(value);
  }
}

type ToolCallPart = { name?: string; args?: unknown; output?: unknown };

/**
 * Reads the child's folded content parts: its last text, the files it wrote or tried to write,
 * the content of its last whole file, and its copies' reports.
 */
export function readSubagentWork(parts: readonly unknown[], steps: number): StepLimitWork {
  const work: StepLimitWork = {
    steps,
    lastText: null,
    files: [],
    attemptedFiles: [],
    answerFile: null,
    unreadableFileCalls: 0,
    copyReports: [],
  };
  for (const part of parts) {
    const type = (part as { type?: unknown } | null | undefined)?.type;
    if (type === ContentTypes.TEXT) {
      const value = (part as { text?: unknown }).text;
      if (typeof value === 'string' && value.trim() !== '') {
        work.lastText = value;
      }
      continue;
    }
    if (type !== ContentTypes.TOOL_CALL) {
      continue;
    }
    const call = (part as { tool_call?: ToolCallPart }).tool_call;
    if (call?.name != null && FILE_WRITING_TOOLS.has(call.name)) {
      const args = parseArgs(call.args);
      const path = typeof args?.path === 'string' && args.path !== '' ? args.path : null;
      if (path == null) {
        work.unreadableFileCalls += 1;
        continue;
      }
      const confirmed = succeeded(call.output);
      addOnce(confirmed ? work.files : work.attemptedFiles, path);
      // Fork (snotra) live-file-write: an attached create_file names its content text.
      const content = args?.content ?? args?.text;
      if (call.name === CREATE_FILE_TOOL_NAME && typeof content === 'string') {
        work.answerFile = { path, content, confirmed };
      }
    } else if (call?.name === PUBLISH_ARTIFACT_TOOL) {
      const file = publishedFilename(call.output);
      if (file != null) {
        addOnce(work.files, file);
      }
    } else if (
      call?.name === Constants.SUBAGENT &&
      typeof call.output === 'string' &&
      call.output.trim() !== ''
    ) {
      work.copyReports.push(call.output);
    }
  }
  work.attemptedFiles = work.attemptedFiles.filter((file) => !work.files.includes(file));
  return work;
}

/**
 * Run-scoped: `observe` is fed every child update, `hook` is registered on `PostToolUse` for the
 * `subagent` tool. A call's folded content is dropped once its result has been read, or once the
 * child says it finished.
 */
export function createSubagentStepLimitRecovery(): {
  observe: (update: SubagentUpdateEvent) => void;
  hook: HookCallback<'PostToolUse'>;
} {
  const aggregators = new Map<string, ContentAggregator>();

  const observe = (update: SubagentUpdateEvent): void => {
    const key = update?.parentToolCallId;
    if (key == null || key === '') {
      return;
    }
    if (update.phase === 'stop') {
      aggregators.delete(key);
      return;
    }
    const event = contentEvent(update);
    if (event == null) {
      return;
    }
    let aggregator = aggregators.get(key);
    if (aggregator == null) {
      aggregator = createContentAggregator();
      aggregators.set(key, aggregator);
    }
    try {
      aggregator.aggregateContent({ event, data: update.data as AggregateInput['data'] });
    } catch (error) {
      logger.warn(
        `[subagentStepLimit] Could not fold phase "${update.phase}" of the subagent call ${key}; its work may be missing if it hits its step limit: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  };

  const hook: HookCallback<'PostToolUse'> = (input) => {
    if (input.toolName !== Constants.SUBAGENT) {
      return {};
    }
    const aggregator = aggregators.get(input.toolUseId);
    aggregators.delete(input.toolUseId);
    const steps = readSubagentStepLimit(input.toolOutput);
    if (steps == null) {
      return {};
    }
    const work = readSubagentWork(aggregator?.contentParts ?? [], steps);
    logger.info(
      `[subagentStepLimit] Subagent call ${input.toolUseId} hit its step limit (${steps} steps); handing its parent ${work.files.length} written and ${work.attemptedFiles.length} attempted file(s), ${work.unreadableFileCalls} unreadable file call(s), ${work.answerFile == null ? 'no' : 'one'} file content, ${work.copyReports.length} report(s) and ${work.lastText == null ? 'no' : 'its last'} text.`,
    );
    return { updatedOutput: buildStepLimitReport(work) };
  };

  return { observe, hook };
}
