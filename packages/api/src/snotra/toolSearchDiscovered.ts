/**
 * Fork (snotra) tool-search-discovered: `tool_search` also finds the tools already loaded.
 *
 * From the turn after a discovery, LibreChat binds a discovered tool directly
 * (`overrideDeferLoadingForDiscoveredTools` in `agents/run.ts` sets `defer_loading` to false),
 * and the SDK search only looks at deferred tools: it names a loaded tool only when the query is
 * its exact name, and calls a server whose tools are all loaded empty. The model then concludes
 * that the tool has disappeared. The SDK's `onlyDeferred: false` would search them, but as tools
 * to load, without saying they are already there, and with every tool in the description.
 *
 * So the search runs on a view of the registry where each loaded tool the model may call
 * directly counts as deferred: one ranking, each tool once. The output then marks those tools
 * `already_loaded` with a note, and they leave `tool_references`, the list of tools to load.
 */
import { tool } from '@langchain/core/tools';
import { logger } from '@librechat/data-schemas';
import {
  Constants,
  createToolSearch,
  extractMcpServerName,
  getBaseToolName,
} from '@librechat/agents';
import type { LCTool, LCToolRegistry, ToolSearchParams } from '@librechat/agents';
import type { RunnableConfig } from '@langchain/core/runnables';

export const ALREADY_LOADED_NOTE = 'already available: call it directly';

type ListedTool = { name?: unknown; status?: unknown; note?: unknown };
type SearchArtifact = { tool_references?: Array<{ tool_name: string }> };
type ToolCallConfig = RunnableConfig & { toolCall?: { toolRegistry?: LCToolRegistry } };

function allowsDirectCall(def: LCTool): boolean {
  return (def.allowed_callers ?? ['direct']).includes('direct');
}

/** The registry the search sees: loaded tools callable directly count as deferred. */
function searchView(registry: LCToolRegistry): { view: LCToolRegistry; loaded: Set<string> } {
  const view: LCToolRegistry = new Map();
  const loaded = new Set<string>();
  for (const [name, def] of registry) {
    if (def.defer_loading !== true && name !== Constants.TOOL_SEARCH && allowsDirectCall(def)) {
      view.set(name, { ...def, defer_loading: true });
      loaded.add(name);
      continue;
    }
    view.set(name, def);
  }
  return { view, loaded };
}

function markListed(tools: unknown, shownLoaded: Set<string>): void {
  if (!Array.isArray(tools)) {
    return;
  }
  for (const entry of tools as ListedTool[]) {
    if (typeof entry.name === 'string' && shownLoaded.has(entry.name)) {
      entry.status = 'already_loaded';
      entry.note = ALREADY_LOADED_NOTE;
    }
  }
}

/** Marks the loaded tools in the SDK's JSON output; a plain-text answer passes unchanged. */
function markLoaded(content: unknown, shownLoaded: Set<string>): unknown {
  if (typeof content !== 'string' || shownLoaded.size === 0) {
    return content;
  }
  let output: { tools?: unknown; tools_by_server?: Record<string, unknown> };
  try {
    output = JSON.parse(content) as typeof output;
  } catch {
    return content;
  }
  markListed(output.tools, shownLoaded);
  for (const tools of Object.values(output.tools_by_server ?? {})) {
    markListed(tools, shownLoaded);
  }
  return JSON.stringify(output, null, 2);
}

export function createDiscoveredAwareToolSearch(params: ToolSearchParams = {}) {
  const search = createToolSearch(params);
  if (params.onlyDeferred === false) {
    return search;
  }
  const displayName = (name: string): string =>
    params.mcpNameFormat === 'base' ? getBaseToolName(name) : name;

  return tool(
    async (input: unknown, runtime: RunnableConfig) => {
      const config = runtime as ToolCallConfig;
      const registry = config.toolCall?.toolRegistry ?? params.toolRegistry;
      if (registry == null) {
        return search.func(input as never, undefined, config);
      }
      const { view, loaded } = searchView(registry);
      const [content, artifact] = (await search.func(input as never, undefined, {
        ...config,
        toolCall: { ...config.toolCall, toolRegistry: view },
      } as RunnableConfig)) as [unknown, SearchArtifact | undefined];
      const shownLoaded = new Set([...loaded].map(displayName));
      const references = artifact?.tool_references?.filter((ref) => !loaded.has(ref.tool_name));
      return [
        markLoaded(content, shownLoaded),
        artifact == null ? artifact : { ...artifact, tool_references: references ?? [] },
      ];
    },
    {
      name: search.name,
      description: search.description,
      schema: search.schema,
      responseFormat: 'content_and_artifact',
    },
  );
}

/**
 * A tool named by an earlier `tool_search` that this turn's registry lacks is skipped without a
 * word upstream; the usual cause is its MCP server missing for the turn. Names only: no argument
 * or result reaches the line.
 */
export function logSkippedDiscoveredTool(toolName: string, agentId: string | undefined): void {
  const server = extractMcpServerName(toolName) ?? 'none';
  logger.warn(
    `[tool-search-discovered] Discovered tool "${toolName}" (server "${server}") is not in the registry of agent "${agentId ?? 'unknown'}" this turn: skipped. Its server may be unavailable.`,
  );
}
