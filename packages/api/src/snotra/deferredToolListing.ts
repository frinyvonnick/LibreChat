/**
 * Fork (snotra) stable-deferred-listing: the tools `tool_search` lists in its own description.
 *
 * `finalizeAgentInput` appends to the `tool_search` description the tools the SDK's
 * `getDeferredToolsListing` counts as deferred, so the model knows what it may search for. `createRun`
 * binds, from the turn after a discovery, every tool a `tool_search` result already found, by writing
 * `defer_loading: false` on the registry entry — the very object its definition is. The found tool
 * therefore left the listing, the description changed, and the box read the whole prompt again
 * (60 000 to 85 000 tokens measured per turn, Qwen4).
 *
 * The listing has to name the agent's tools as they were configured, so it stays the same from one
 * turn to the next while the agent's own tools do not change. A tool the conversation found is called
 * directly from then on, which needs nothing in the listing, and the SDK's search still finds it by
 * name and reports it already available.
 */
import { logger } from '@librechat/data-schemas';
import { getDeferredToolsListing } from '@librechat/agents';
import type { LCTool, LCToolRegistry } from '@librechat/agents';

/** What `createRun` kept for the tools this conversation discovered through `tool_search`. */
export type ConfiguredToolState = ReadonlyMap<string, { appended?: true; deferLoading?: boolean }>;

/** The registry with `defer_loading` back on what the conversation overrode, or itself when nothing changed. */
function restore(
  toolRegistry: LCToolRegistry | undefined,
  configuredToolState: ConfiguredToolState,
): LCToolRegistry | undefined {
  if (toolRegistry == null) {
    return toolRegistry;
  }
  const listed = new Map<string, LCTool>();
  let changed = false;
  for (const [name, tool] of toolRegistry) {
    const deferredAgain =
      configuredToolState.get(name)?.deferLoading === true && tool.defer_loading !== true;
    if (deferredAgain) {
      changed = true;
    }
    listed.set(name, deferredAgain ? { ...tool, defer_loading: true } : tool);
  }
  return changed ? listed : toolRegistry;
}

/** The state `createRun` keeps as a record, turned into the map the catalog reads. */
export function toConfiguredToolState(
  state: Record<string, { appended?: true; deferLoading?: boolean }>,
): ConfiguredToolState {
  return new Map(Object.entries(state));
}

/**
 * The catalog `finalizeAgentInput` appends to the `tool_search` description, or undefined when there
 * is nothing to list. The registry it reads is the agent's own, with `defer_loading` put back on every
 * tool this conversation found: the copies carry that flag, never the registry's own objects, which
 * the run shares with the graph and which carry the bound state. A name that is no longer in the
 * registry, a server down for this turn, stays out, and so does a tool the conversation appended,
 * which was never deferred.
 */
export function deferredToolsCatalog(
  toolRegistry: LCToolRegistry | undefined,
  configuredToolState: ConfiguredToolState,
): string | undefined {
  try {
    /** No discovery to undo this turn, so the agent's own registry is the listing already. */
    const listed =
      configuredToolState.size === 0 ? toolRegistry : restore(toolRegistry, configuredToolState);
    /** An empty listing means nothing to search: the description keeps its own instructions. */
    return getDeferredToolsListing(listed, true) || undefined;
  } catch {
    // The SDK groups by server in a plain object. Names like "constructor" can break listing.
    logger.warn('[createRun] Could not list deferred tools, keeping the search instructions');
    return undefined;
  }
}
