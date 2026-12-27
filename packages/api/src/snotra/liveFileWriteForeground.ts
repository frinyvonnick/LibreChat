/**
 * Fork (snotra) live-file-write: a background child cannot pause for a human, so the SDK blocks
 * every tool of that child that asks for approval ("Background approval denied"). A parent
 * (Snotra) that launches a listed agent (Coder léger) in the background, as its instructions say,
 * would then never show the approval card of the mode « demander ». This `PreToolUse` hook on the
 * parent's `subagent` call runs such a launch in the foreground whenever the agent's file writes
 * would be asked about, so the child's card reaches the person. It asks the same question as the
 * previews (`createLiveFileWriteApproval`), for `create_file` and for `edit_file`. Where both write
 * without asking, the launch runs in the background, even when the parent forgot to ask for it:
 * the rule lives here alone (27/12). `PreToolUse` hooks run in parallel on the same input and the
 * last registered `updatedInput` wins: this hook, registered after the hooks of librechat.yaml,
 * states the final input of every listed launch, so a hook that forces the background cannot
 * undo it (seen on the bench of 27/12). A foreground run cannot continue a thread: the dropped
 * `subagent_thread_id` starts a fresh session, and the note says so. Two more hooks tell the
 * parent that a listed agent which failed in the foreground left its files as they were.
 */
import { Constants } from '@librechat/agents';
import type { HookCallback, HookRegistry } from '@librechat/agents';
import { logger } from '@librechat/data-schemas';
import { readLiveFileWriteApproval } from './liveFileWriteApproval';
import type { LiveFileWriteApproval } from './liveFileWriteApproval';
import { STOPPED_TASK_FILES_NOTE } from './stoppedTaskFiles';
import type { StreamedToolName } from './liveFileWrite';
import type { TLiveFileWriteConfig } from 'librechat-data-provider';

/** A file name the machine's policy judges like any file of the workspace. */
const FOREGROUND_PROBE_FILE_PATH = 'snotra-foreground-probe';
const WRITE_TOOL_NAMES: readonly StreamedToolName[] = ['create_file', 'edit_file'];

const FOREGROUND_NOTE =
  'This subagent ran in the foreground, not in the background: its file writes need the ' +
  "person's approval in the current mode, and only a foreground run can show the approval card. " +
  'Its result above is final: there is no background_task_id to check or cancel.';

/** A foreground run cannot go on a background thread: the continuation was dropped. */
const FRESH_SESSION_NOTE =
  ' Its subagent_thread_id was dropped, since only a background run can continue a thread: ' +
  'this run started a fresh session that remembers nothing of the previous one. Its task must ' +
  'give the file path and its current state.';

/** The text of a subagent's result, as the parent reads it. */
function resultText(output: unknown): string {
  if (typeof output === 'string') return output;
  if (!Array.isArray(output)) return '';
  return output
    .map((part) =>
      part != null &&
      typeof part === 'object' &&
      typeof (part as { text?: unknown }).text === 'string'
        ? (part as { text: string }).text
        : '',
    )
    .join('');
}

/** The SDK's prefix on the result of a subagent that failed (`createSubagentFailure`). */
const SUBAGENT_FAILURE_PREFIX = 'Subagent error:';

async function writesWithoutAsking(
  approval: LiveFileWriteApproval | undefined,
  agentId: string,
): Promise<boolean> {
  if (approval == null) return false;
  try {
    for (const toolName of WRITE_TOOL_NAMES) {
      if (!(await approval({ agentId, filePath: FOREGROUND_PROBE_FILE_PATH, toolName })))
        return false;
    }
    return true;
  } catch (error) {
    logger.warn(
      '[liveFileWriteForeground] Could not read the write approval; running in the foreground',
      {
        message: error instanceof Error ? error.message : String(error),
      },
    );
    return false;
  }
}

export function createLiveFileWriteForegroundHook(input: {
  /** `snotra.liveFileWrite.agentIds`. */
  agentIds: readonly string[];
  /** The run's approval, read at each launch: the mode can change, and the run notes it late. */
  approval: () => LiveFileWriteApproval | undefined;
}): HookCallback<'PreToolUse'> {
  const { agentIds, approval } = input;
  return async ({ toolName, toolInput }) => {
    if (toolName !== Constants.SUBAGENT) return {};
    const agentId = toolInput.subagent_type;
    if (typeof agentId !== 'string' || !agentIds.includes(agentId)) return {};
    // Every listed launch states its final input, even an unchanged one: the last `updatedInput`
    // wins, and this hook is registered after those of librechat.yaml.
    if (await writesWithoutAsking(approval(), agentId)) {
      // A parent that forgot the background flag would wait for the whole file.
      return { updatedInput: { ...toolInput, run_in_background: true } };
    }
    const background = toolInput.run_in_background === true || toolInput.subagent_thread_id != null;
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { run_in_background, subagent_thread_id, ...foreground } = toolInput;
    if (!background) return { updatedInput: foreground };
    const note =
      subagent_thread_id != null ? FOREGROUND_NOTE + FRESH_SESSION_NOTE : FOREGROUND_NOTE;
    return { updatedInput: foreground, additionalContext: note };
  };
}

/**
 * A listed agent that failed in the foreground leaves its files as the failure found them; the
 * parent hears it with the result (decision of 27/12, « le fichier reste en l'état »).
 */
function listed(agentIds: readonly string[], toolName: string, toolInput: Record<string, unknown>) {
  return (
    toolName === Constants.SUBAGENT &&
    typeof toolInput.subagent_type === 'string' &&
    agentIds.includes(toolInput.subagent_type)
  );
}

export function createFailedChildFilesHook(
  agentIds: readonly string[],
): HookCallback<'PostToolUse'> {
  return async ({ toolName, toolInput, toolOutput }) =>
    listed(agentIds, toolName, toolInput) &&
    resultText(toolOutput).trimStart().startsWith(SUBAGENT_FAILURE_PREFIX)
      ? { additionalContext: STOPPED_TASK_FILES_NOTE }
      : {};
}

export function createThrownChildFilesHook(
  agentIds: readonly string[],
): HookCallback<'PostToolUseFailure'> {
  return async ({ toolName, toolInput }) =>
    listed(agentIds, toolName, toolInput) ? { additionalContext: STOPPED_TASK_FILES_NOTE } : {};
}

/**
 * Registers the hooks on a run that can show approval cards; a run that cannot has no use for
 * them. The approval is the one the run left for its previews (`noteLiveFileWriteApproval`).
 */
export function registerLiveFileWriteForeground(
  hooks: HookRegistry | undefined,
  config: Partial<TLiveFileWriteConfig> | undefined,
  runId: string | undefined,
): void {
  if (hooks == null || config?.agentIds == null || config.agentIds.length === 0) return;
  const { agentIds } = config;
  const approval = () => (runId == null ? undefined : readLiveFileWriteApproval(runId));
  const pattern = `^${Constants.SUBAGENT}$`;
  hooks.register('PreToolUse', {
    pattern,
    hooks: [createLiveFileWriteForegroundHook({ agentIds, approval })],
  });
  hooks.register('PostToolUse', { pattern, hooks: [createFailedChildFilesHook(agentIds)] });
  hooks.register('PostToolUseFailure', { pattern, hooks: [createThrownChildFilesHook(agentIds)] });
}
