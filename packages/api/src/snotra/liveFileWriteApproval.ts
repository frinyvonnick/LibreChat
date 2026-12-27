/**
 * Fork (snotra) live-file-write: whether a preview may write. A preview writes before the real
 * `create_file` is approved, so it writes only where that call would not be asked about.
 * `createRun` leaves the run's approval here ({@link createLiveFileWriteApproval}); the run's
 * writer (`liveFileWriteTarget`) reads it again at each preview. Kept apart from the writer's
 * target, which reaches the handlers, so `createRun` can import it without a cycle.
 */
import type { HookCallback } from '@librechat/agents';
import type { LiveFileWriteRequest, StreamedToolName } from './liveFileWrite';
import type { ResolvedToolApprovalHook } from '~/agents/hitl/hooks';
import { resolvedToolApprovalHooksCanMatch } from '~/agents/hitl/hooks';
import { LIVE_FILE_WRITE_IDLE_TTL_MS } from './liveFileWrite';

/**
 * Whether the run would let this preview's agent write this file with this tool without asking;
 * the tool is `create_file` when not given.
 */
export type LiveFileWriteApproval = (
  request: Pick<LiveFileWriteRequest, 'agentId' | 'filePath'> &
    Partial<Pick<LiveFileWriteRequest, 'toolName'>>,
) => Promise<boolean>;

type ApprovalEntry = { approval?: LiveFileWriteApproval; lastUsed: number };
/** Runs that have a writer, and the approval each one left. */
const approvalsByRun = new Map<string, ApprovalEntry>();

/** Opens a run's place for its approval: only a run with a writer keeps one. */
export function openLiveFileWriteApproval(runId: string): void {
  const now = Date.now();
  for (const [id, entry] of approvalsByRun) {
    if (now - entry.lastUsed > LIVE_FILE_WRITE_IDLE_TTL_MS) approvalsByRun.delete(id);
  }
  approvalsByRun.set(runId, { lastUsed: now });
}

/** The approval a run left; undefined when it left none, and then no preview writes. */
export function readLiveFileWriteApproval(runId: string): LiveFileWriteApproval | undefined {
  const entry = approvalsByRun.get(runId);
  if (entry != null) entry.lastUsed = Date.now();
  return entry?.approval;
}

/** Leaves the run's approval for its previews; a run without a writer keeps none. */
export function noteLiveFileWriteApproval(
  runId: string | undefined,
  approval: LiveFileWriteApproval,
): void {
  const entry = runId == null ? undefined : approvalsByRun.get(runId);
  if (entry == null) return;
  entry.approval = approval;
  entry.lastUsed = Date.now();
}

type PreToolUseInput = Parameters<HookCallback<'PreToolUse'>>[0];

function scopesAgent(hook: ResolvedToolApprovalHook, agentId: string): boolean {
  return hook.agentIds == null || hook.agentIds.has(agentId);
}

function compiles(matcher: string | undefined): boolean {
  if (matcher == null) return true;
  try {
    new RegExp(matcher);
    return true;
  } catch {
    return false;
  }
}

/**
 * The approval of a run's previews, from the hooks its real `create_file` goes through. A
 * preview may write only when the machine's policy, under the mode read now, allows the write
 * outright; when the static policy neither asks nor denies; and when no tool approval hook can
 * see `create_file` for that agent, since such a hook decides on the whole call, which a preview
 * does not have yet, nor one whose matcher does not compile (the original check would skip it).
 * A run under a grant (a schedule, an API key) gets none, since its grant policy may ask or deny
 * any tool; nor does a run while plugin hooks are installed, read at each preview; nor an agent
 * whose own `create_file` approval mode (agent editor) is set to anything but `allow`, the
 * remembering modes included, since a remembered approval is checked only on the real call. The skill
 * learning hook needs no check of its own: it asks only for a skill file, which the machine's
 * policy already asks about. An `edit_file` preview goes through the same checks, each one asked
 * about `edit_file` (27/12).
 */
export function createLiveFileWriteApproval(input: {
  /** The run's `createAttachedCodeEnvironmentPolicyHook`, which reads the live mode. */
  machineHook: HookCallback<'PreToolUse'> | undefined;
  /** The run's static tool approval policy, for `create_file`. */
  policyHook?: HookCallback<'PreToolUse'>;
  approvalHooks: readonly ResolvedToolApprovalHook[];
  /** The run executes under a grant (`grantExecution`), whose policy hook gates every tool. */
  delegated?: boolean;
  /** Whether plugin hooks are installed now (`getPluginHookSource()?.hasHooks()`). */
  pluginHooks?: () => boolean;
  /** The agent's `tool_options.<tool>.approval_mode`, read by the agent approval session hook. */
  agentApprovalMode?: (agentId: string, toolName: StreamedToolName) => string | undefined;
}): LiveFileWriteApproval {
  const { machineHook, policyHook, approvalHooks, delegated, pluginHooks, agentApprovalMode } =
    input;
  return async ({ agentId, filePath, toolName = 'create_file' }) => {
    if (machineHook == null || delegated === true || pluginHooks?.() === true) return false;
    const agentMode = agentApprovalMode?.(agentId, toolName);
    if (agentMode != null && agentMode !== 'allow') return false;
    if (resolvedToolApprovalHooksCanMatch(approvalHooks, [toolName], agentId)) return false;
    if (approvalHooks.some((hook) => scopesAgent(hook, agentId) && !compiles(hook.matcher)))
      return false;
    const call = {
      hook_event_name: 'PreToolUse',
      runId: '',
      executingAgentId: agentId,
      toolName,
      toolInput: { path: `workspace/${filePath}` },
      toolUseId: '',
    } as PreToolUseInput;
    const signal = new AbortController().signal;
    if (policyHook != null) {
      const policy = await policyHook(call, signal);
      if (policy?.decision === 'ask' || policy?.decision === 'deny') return false;
    }
    return (await machineHook(call, signal))?.decision === 'allow';
  };
}
