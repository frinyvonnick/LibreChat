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
 * So the SDK search runs twice. The first is upstream's, on the real registry: the deferred tools
 * keep every `max_results` slot, and its `tool_references` (the tools to load) stay as they are.
 * The second runs on the loaded tools alone, each counted as deferred, with the same arguments;
 * its hits are added after the first ones, marked `already_loaded` with a note. A tool named by
 * both appears once. A loaded tool that a capability guard of `loadToolsForExecution` refuses
 * later would still be announced, as the SDK already did for an exact-name query.
 */
import { logger } from '@librechat/data-schemas';
import { DynamicStructuredTool, tool } from '@langchain/core/tools';
import { Constants, createToolSearch, extractMcpServerName } from '@librechat/agents';
import { logToolSearchResult } from './toolSearchTelemetry';
import type { LCTool, LCToolRegistry, ToolSearchParams } from '@librechat/agents';
import type { RunnableConfig } from '@langchain/core/runnables';

export const ALREADY_LOADED_NOTE = 'already available: call it directly';
/** The SDK's diagnosis of a server whose tools are all loaded: wrong once they are listed. */
const IDLE_SERVER_NOTE = 'Registered with no tools left to search';

type ListedTool = { name?: unknown; status?: unknown; note?: unknown };
type SearchOutput = {
  found?: number;
  next?: unknown;
  tools?: ListedTool[];
  notes?: string[];
  total_tools?: number;
  tools_by_server?: Record<string, ListedTool[]>;
};
type ToolCallConfig = RunnableConfig & {
  toolCall?: { id?: unknown; toolRegistry?: LCToolRegistry };
};

function allowsDirectCall(def: LCTool): boolean {
  return (def.allowed_callers ?? ['direct']).includes('direct');
}

/** The second search's registry: the loaded tools the model may call directly, as deferred. */
function loadedOnly(registry: LCToolRegistry): LCToolRegistry {
  const view: LCToolRegistry = new Map();
  for (const [name, def] of registry) {
    if (def.defer_loading === true || name === Constants.TOOL_SEARCH || !allowsDirectCall(def)) {
      continue;
    }
    view.set(name, { ...def, defer_loading: true });
  }
  return view;
}

function parse(content: unknown): SearchOutput | undefined {
  if (typeof content !== 'string') {
    return undefined;
  }
  try {
    const output = JSON.parse(content) as unknown;
    return output != null && typeof output === 'object' ? (output as SearchOutput) : undefined;
  } catch {
    return undefined;
  }
}

function mark(entry: ListedTool): ListedTool {
  entry.status = 'already_loaded';
  entry.note = ALREADY_LOADED_NOTE;
  return entry;
}

/** Adds the loaded hits after upstream's, each name once; returns false when nothing was added. */
function appendLoaded(target: ListedTool[], loaded: ListedTool[] | undefined): boolean {
  const seen = new Set(target.map((entry) => entry.name));
  let added = false;
  for (const entry of loaded ?? []) {
    if (!seen.has(entry.name)) {
      target.push(mark(entry));
      added = true;
    }
  }
  return added;
}

function merge(upstream: unknown, loaded: unknown): unknown {
  const extra = parse(loaded);
  const hasHits =
    (extra?.tools?.length ?? 0) > 0 ||
    Object.values(extra?.tools_by_server ?? {}).some((tools) => tools.length > 0);
  if (extra == null || !hasHits) {
    return upstream;
  }
  const output = parse(upstream);
  if (output == null) {
    /** Upstream found nothing to load (plain text): the loaded hits are the whole answer. */
    extra.tools?.forEach(mark);
    Object.values(extra.tools_by_server ?? {}).forEach((tools) => tools.forEach(mark));
    return JSON.stringify(extra, null, 2);
  }
  /** The SDK's own exact-name hits on loaded tools get the note too. */
  output.tools?.forEach((entry) => entry.status === 'already_loaded' && mark(entry));
  let added = false;
  if (output.tools != null) {
    added = appendLoaded(output.tools, extra.tools);
    output.found = output.tools.length;
    output.next ??= extra.next;
  }
  if (output.tools_by_server != null) {
    for (const [server, tools] of Object.entries(extra.tools_by_server ?? {})) {
      output.tools_by_server[server] ??= [];
      added = appendLoaded(output.tools_by_server[server], tools) || added;
    }
    output.total_tools = Object.values(output.tools_by_server).reduce(
      (count, tools) => count + tools.length,
      0,
    );
  }
  if (added && output.notes != null) {
    output.notes = output.notes.filter((note) => !note.includes(IDLE_SERVER_NOTE));
  }
  return JSON.stringify(output, null, 2);
}

export function createDiscoveredAwareToolSearch(
  params: ToolSearchParams = {},
): DynamicStructuredTool {
  const search = createToolSearch(params);
  if (params.onlyDeferred === false) {
    return search;
  }

  /**
   * `tool()` builds an unstructured tool when the schema accepts strings only. The SDK's search
   * takes an object today; checked below rather than assumed.
   */
  const discoveredAware = tool(
    async (input: unknown, runtime: RunnableConfig) => {
      const config = runtime as ToolCallConfig;
      const registry = config.toolCall?.toolRegistry ?? params.toolRegistry;
      const [content, artifact] = (await search.func(input as never, undefined, config)) as [
        unknown,
        unknown,
      ];
      const view = registry == null ? undefined : loadedOnly(registry);
      if (view == null || view.size === 0) {
        logToolSearchResult(config.toolCall?.id, input, content);
        return [content, artifact];
      }
      const [loadedContent] = (await search.func(input as never, undefined, {
        ...config,
        toolCall: { ...config.toolCall, toolRegistry: view },
      } as RunnableConfig)) as [unknown, unknown];
      const merged = merge(content, loadedContent);
      logToolSearchResult(config.toolCall?.id, input, merged);
      return [merged, artifact];
    },
    {
      name: search.name,
      description: search.description,
      schema: search.schema,
      responseFormat: 'content_and_artifact',
    },
  );
  if (!(discoveredAware instanceof DynamicStructuredTool)) {
    throw new Error(`${search.name}: the discovered-aware search is not a structured tool`);
  }
  return discoveredAware;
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
