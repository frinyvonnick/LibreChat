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
 * `write_file`, get no preview. An edit reads its file once, through an exact `preview_edit`
 * of the text it replaces into itself, after the same approval asked about `edit_file`; a
 * machine without `preview_edit` and `edit_file`, a match that is not exact, or a file with a
 * BOM, gets no edit preview. The original comes back through an `edit_file` of the whole last
 * preview, guarded by its hash, so the machine refuses it over a file changed since; it is not
 * asked about, since it only undoes the call's own previews. A stopped child loses its dispatch
 * lease at once (`providerLease`), before the SDK says it stopped: the restore goes out under a
 * lease of its own, but only while the lease the previews were written under is not lost to a
 * successor. A successor replaying the same edit to its end leaves exactly the last preview, and
 * the hash guard could not tell its real edit from the preview.
 */
import { createHash } from 'node:crypto';
import { logger } from '@librechat/data-schemas';
import type { TLiveFileWriteConfig } from 'librechat-data-provider';
import type { WorkspaceDispatchLease } from '~/stream/internal/providerLease';
import type { CodeExecutionContext } from '~/agents/execution';
import type { ToolExecuteOptions } from '~/agents/handlers';
import type { LiveFileWriteRequest } from './liveFileWrite';
import type { ServerRequest } from '~/types';
import {
  createLiveFileWriter,
  LIVE_FILE_WRITE_IDLE_TTL_MS,
  registerLiveFileWriter,
} from './liveFileWrite';
import {
  getWorkspaceDispatchLease,
  withDetachedWorkspaceDispatch,
} from '~/stream/internal/providerLease';
import { openLiveFileWriteApproval, readLiveFileWriteApproval } from './liveFileWriteApproval';
import { attachedWorkspaceMutationParams, selectedWorkspaceId } from '~/agents/handlers';
import { WorkspaceToolHttpError } from '~/code/workspace';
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

/** The lease a restore goes out under: open while the previews' own lease is not lost. */
function restoreDispatchLease(
  previews: WorkspaceDispatchLease | undefined,
): WorkspaceDispatchLease {
  const open = () => previews?.lost?.() !== true;
  return { canDispatch: open, canDispatchDetached: open, lost: () => !open() };
}

/** Registers the run's writer; false when the run cannot stream files, and nothing changes. */
export function registerRunLiveFileWrite(input: {
  runId: string | undefined;
  config: TLiveFileWriteConfig | undefined;
  /** The primary agent's context, when it has code tools of its own. */
  codeExecutionContext: CodeExecutionContext | null | undefined;
  writeWorkspaceFile: ToolExecuteOptions['writeWorkspaceFile'];
  /** Read and put back the file an edit previews; without both, no edit is previewed. */
  previewWorkspaceEdit?: ToolExecuteOptions['previewWorkspaceEdit'];
  editWorkspaceFile?: ToolExecuteOptions['editWorkspaceFile'];
  req?: ServerRequest;
  primaryAgentId?: string;
}): boolean {
  const { runId, config, codeExecutionContext, writeWorkspaceFile, req, primaryAgentId } = input;
  const { previewWorkspaceEdit, editWorkspaceFile } = input;
  /** The dispatch lease each file's last edit preview was written under. */
  const previewLeases = new Map<string, WorkspaceDispatchLease | undefined>();
  const previewKey = ({
    agentId,
    subagentRunId,
    filePath,
  }: Pick<LiveFileWriteRequest, 'agentId' | 'subagentRunId' | 'filePath'>) =>
    JSON.stringify([subagentRunId ?? null, agentId, filePath]);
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
  /** The approved attached context of a preview, else an error that ends its previews. */
  const approvedContext = async (
    request: Pick<LiveFileWriteRequest, 'agentId' | 'subagentRunId' | 'filePath' | 'toolName'>,
  ) => {
    run.lastUsed = Date.now();
    const approval = readLiveFileWriteApproval(runId);
    if (approval == null || !(await approval(request)))
      throw new Error('the run would ask before this write');
    return attachedContext(request);
  };
  const attachedContext = ({
    agentId,
    subagentRunId,
  }: Pick<LiveFileWriteRequest, 'agentId' | 'subagentRunId'>) => {
    const context =
      (subagentRunId != null ? run.contexts.get(childKey(subagentRunId)) : undefined) ??
      run.contexts.get(agentKey(agentId));
    if (context?.environmentType !== 'attached')
      throw new Error('no attached machine for this agent');
    return context;
  };
  const writer = createLiveFileWriter({
    agentIds: config.agentIds,
    ...(previewWorkspaceEdit != null && editWorkspaceFile != null
      ? {
          readEditBase: async ({ agentId, subagentRunId, filePath, oldText }) => {
            const request = { agentId, subagentRunId, filePath, toolName: 'edit_file' as const };
            const context = await approvedContext(request);
            const workspaceId = selectedWorkspaceId(context, 'preview_edit');
            if (
              workspaceId == null ||
              selectedWorkspaceId(context, 'write_file') == null ||
              selectedWorkspaceId(context, 'edit_file') == null
            )
              throw new Error('no workspace for preview_edit, write_file and edit_file');
            // Exact, as the matching is not sent; a worker that says otherwise gets no preview.
            const result = await previewWorkspaceEdit({
              file_path: filePath,
              edits: [{ oldText, newText: oldText }],
              ...attachedWorkspaceMutationParams(context, workspaceId, req, undefined),
            });
            const exact = result.matches?.every((match) => match.strategy === 'exact') ?? true;
            if (!exact || result.hasUtf8Bom || result.replacements !== 1) return undefined;
            return result.content;
          },
          restoreEdit: async ({ agentId, subagentRunId, filePath, expected, original }) => {
            const lease = previewLeases.get(previewKey({ agentId, subagentRunId, filePath }));
            if (lease?.lost?.() === true) throw new Error('the generation was taken over');
            const context = attachedContext({ agentId, subagentRunId });
            const workspaceId = selectedWorkspaceId(context, 'edit_file');
            if (workspaceId == null) throw new Error('no workspace for edit_file');
            try {
              await withDetachedWorkspaceDispatch(restoreDispatchLease(lease), () =>
                editWorkspaceFile({
                  file_path: filePath,
                  edits: [{ oldText: expected, newText: original }],
                  expected_base_sha256: createHash('sha256').update(expected, 'utf8').digest('hex'),
                  ...attachedWorkspaceMutationParams(context, workspaceId, req, undefined),
                }),
              );
              return true;
            } catch (error) {
              // The file is no longer the one the preview left.
              if (error instanceof WorkspaceToolHttpError && error.upstreamStatus === 409)
                return false;
              throw error;
            }
          },
        }
      : {}),
    target: async (request) => {
      const { filePath, content, overwrite } = request;
      const context = await approvedContext(request);
      if (request.toolName === 'edit_file')
        previewLeases.set(previewKey(request), getWorkspaceDispatchLease());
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
