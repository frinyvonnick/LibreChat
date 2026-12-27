/**
 * Fork (snotra) live-file-write: where a run's previews go, and whether they may. A run of the
 * agents of `snotra.liveFileWrite` gets a writer when the request can write files; each child of
 * the run leaves its own code context here when the SDK starts it (`subagentRunId`), because a
 * parent without code tools has no context while its child works in the conversation's folder,
 * and two children of one agent may work in two folders. A preview goes to the workspace that
 * context selected, through the run's own `writeWorkspaceFile` and the parameters the real
 * `create_file` uses (`attachedWorkspaceMutationParams`), so it reaches the same folder through
 * the same relay.
 *
 * A preview writes before the real call is approved, so it writes only where that call would
 * not be asked about: the approval `createRun` left (`liveFileWriteApproval`) is read again at
 * each preview. A run without one, and an agent without an attached machine allowed to
 * `write_file`, get no preview.
 */
import { logger } from '@librechat/data-schemas';
import type { TLiveFileWriteConfig } from 'librechat-data-provider';
import type { CodeExecutionContext } from '~/agents/execution';
import type { ToolExecuteOptions } from '~/agents/handlers';
import type { ServerRequest } from '~/types';
import {
  createLiveFileWriter,
  LIVE_FILE_WRITE_IDLE_TTL_MS,
  registerLiveFileWriter,
} from './liveFileWrite';
import { openLiveFileWriteApproval, readLiveFileWriteApproval } from './liveFileWriteApproval';
import { attachedWorkspaceMutationParams, selectedWorkspaceId } from '~/agents/handlers';
import { hasActiveFileFieldPolicy } from '~/protection';

type RunState = {
  /** Contexts by child run, and by agent for the primary agent and a child of unknown run. */
  contexts: Map<string, CodeExecutionContext>;
  lastUsed: number;
};
const runs = new Map<string, RunState>();

function dropIdleRuns(now: number): void {
  for (const [runId, run] of runs) {
    if (now - run.lastUsed > LIVE_FILE_WRITE_IDLE_TTL_MS) runs.delete(runId);
  }
}

const agentKey = (agentId: string) => `agent:${agentId}`;
const childKey = (subagentRunId: string) => `child:${subagentRunId}`;

/**
 * Leaves a child's code context for the previews of its run, under its own child run
 * (`subagentRunId`, the SDK's `executionId`); a run without a writer keeps none.
 */
export function noteLiveFileWriteAgentContext(
  runId: string | undefined,
  agentId: string | undefined,
  context: CodeExecutionContext | null | undefined,
  subagentRunId?: string,
): void {
  if (runId == null || agentId == null || context == null) return;
  const run = runs.get(runId);
  if (run == null) return;
  run.contexts.set(subagentRunId != null ? childKey(subagentRunId) : agentKey(agentId), context);
  run.lastUsed = Date.now();
}

/** Registers the run's writer; false when the run cannot stream files, and nothing changes. */
export function registerRunLiveFileWrite(input: {
  runId: string | undefined;
  config: TLiveFileWriteConfig | undefined;
  /** The primary agent's context, when it has code tools of its own. */
  codeExecutionContext: CodeExecutionContext | null | undefined;
  writeWorkspaceFile: ToolExecuteOptions['writeWorkspaceFile'];
  req?: ServerRequest;
  primaryAgentId?: string;
}): boolean {
  const { runId, config, codeExecutionContext, writeWorkspaceFile, req, primaryAgentId } = input;
  const skip = (reason: string): false => {
    if (config != null) logger.debug('[snotra:liveFileWrite] run not streamed', { runId, reason });
    return false;
  };
  if (config == null) return false;
  if (runId == null) return skip('no run id');
  if (writeWorkspaceFile == null) return skip('no writeWorkspaceFile');
  // A content filter reads a file before it is written: a preview would skip it.
  if (hasActiveFileFieldPolicy(req?.config?.filters, ['name', 'content', 'extracted_text'])) {
    return skip('content filter');
  }
  const now = Date.now();
  dropIdleRuns(now);
  const run: RunState = { contexts: new Map(), lastUsed: now };
  runs.set(runId, run);
  openLiveFileWriteApproval(runId);
  if (primaryAgentId != null && codeExecutionContext != null)
    run.contexts.set(agentKey(primaryAgentId), codeExecutionContext);
  const writer = createLiveFileWriter({
    agentIds: config.agentIds,
    target: async ({ agentId, subagentRunId, filePath, content, overwrite }) => {
      run.lastUsed = Date.now();
      const approval = readLiveFileWriteApproval(runId);
      if (approval == null || !(await approval({ agentId, filePath })))
        throw new Error('the run would ask before this write');
      const context =
        (subagentRunId != null ? run.contexts.get(childKey(subagentRunId)) : undefined) ??
        run.contexts.get(agentKey(agentId));
      if (context?.environmentType !== 'attached')
        throw new Error('no attached machine for this agent');
      const workspaceId = selectedWorkspaceId(context, 'write_file');
      if (workspaceId == null) throw new Error('no workspace for write_file');
      const result = await writeWorkspaceFile({
        file_path: filePath,
        content,
        overwrite,
        ...attachedWorkspaceMutationParams(context, workspaceId, req, undefined),
      });
      return { created: result.created };
    },
    log: (event, detail) => logger.debug(`[snotra:liveFileWrite] ${event}`, { runId, ...detail }),
  });
  registerLiveFileWriter(runId, writer);
  logger.debug('[snotra:liveFileWrite] run streamed', { runId, agentIds: config.agentIds });
  return true;
}
