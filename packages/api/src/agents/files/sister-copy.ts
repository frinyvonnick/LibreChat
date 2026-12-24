import type { RunFileProvenance } from 'librechat-data-provider';

/**
 * Fork (snotra), feature sister-copy-file: the produce-review loop of a specialised agent runs each
 * step in a fresh copy of itself, and the review copy must read what the production copy
 * published. `manifest.ts` calls this by one line; `sister-copy-run.ts` gives the copy its tools.
 */

/**
 * A file published by a copy (`self`) of the same agent under the same parent execution, when
 * that parent is the agent itself. A named agent spawned by the same parent, or another call of
 * an agent the parent spawned, gains nothing.
 */
export function isSisterCopy(
  execution: { parentId?: string; parentAgentId?: string } | undefined,
  actor: { agentId: string },
  provenance: RunFileProvenance,
): boolean {
  return (
    execution != null &&
    provenance.parentExecutionId != null &&
    provenance.agentId === actor.agentId &&
    provenance.parentAgentId === actor.agentId &&
    execution.parentId === provenance.parentExecutionId &&
    execution.parentAgentId === actor.agentId
  );
}
