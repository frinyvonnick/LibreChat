/**
 * Fork (snotra) live-file-write: where a run's previews go. A run of the agents of
 * `snotra.liveFileWrite` gets a writer when the request can write files; each agent of the run
 * leaves its own code context here when it is initialized (the parent at registration, a child
 * when the SDK starts it), because a parent without code tools has no context while its child
 * works in the conversation's folder. A preview of an agent goes to the workspace its context
 * selected, through the run's own `writeWorkspaceFile` and the parameters the real `create_file`
 * uses (`attachedWorkspaceMutationParams`), so it reaches the same folder through the same relay.
 * An agent without an attached machine allowed to `write_file` gets no preview.
 */
import { logger } from '@librechat/data-schemas';
import type { TLiveFileWriteConfig } from 'librechat-data-provider';
import type { CodeExecutionContext } from '~/agents/execution';
import type { ToolExecuteOptions } from '~/agents/handlers';
import type { ServerRequest } from '~/types';
import { attachedWorkspaceMutationParams, selectedWorkspaceId } from '~/agents/handlers';
import { createLiveFileWriter, registerLiveFileWriter } from './liveFileWrite';
import { hasActiveFileFieldPolicy } from '~/protection';

/** A run's agents and their contexts; dropped with the run's writer after the same idle time. */
const contextsByRun = new Map<string, Map<string, CodeExecutionContext>>();
/** The same bound as the writer registry: the SDK ends a child at 30 minutes. */
const CONTEXT_IDLE_TTL_MS = 35 * 60 * 1000;
const contextRunTimes = new Map<string, number>();

function dropIdleContexts(now: number): void {
  for (const [runId, time] of contextRunTimes) {
    if (now - time > CONTEXT_IDLE_TTL_MS) {
      contextRunTimes.delete(runId);
      contextsByRun.delete(runId);
    }
  }
}

/** Leaves an agent's code context for the previews of its run; a run without a writer keeps none. */
export function noteLiveFileWriteAgentContext(
  runId: string | undefined,
  agentId: string | undefined,
  context: CodeExecutionContext | null | undefined,
): void {
  if (runId == null || agentId == null || context == null) return;
  const contexts = contextsByRun.get(runId);
  if (contexts == null) return;
  contexts.set(agentId, context);
  contextRunTimes.set(runId, Date.now());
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
  dropIdleContexts(now);
  const contexts = new Map<string, CodeExecutionContext>();
  contextsByRun.set(runId, contexts);
  contextRunTimes.set(runId, now);
  if (primaryAgentId != null && codeExecutionContext != null)
    contexts.set(primaryAgentId, codeExecutionContext);
  const writer = createLiveFileWriter({
    agentIds: config.agentIds,
    target: async ({ agentId, filePath, content, overwrite }) => {
      const context = contexts.get(agentId);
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
