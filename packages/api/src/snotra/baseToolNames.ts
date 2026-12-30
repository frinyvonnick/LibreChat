/**
 * Fork (snotra) base-tool-names: for the box's endpoint, the request names the agent's own tools in
 * `chat_template_kwargs.base_tool_names`.
 *
 * Once `tool_search` finds a tool, LibreChat binds it for the rest of the conversation. The box's
 * chat template (Qwen4) renders such a tool next to the `tool_search` result that found it; when
 * that result leaves the history (a summary, a rewrite), the template put the tool back in the tool
 * block at the head of the prompt, and llama-server read the whole prompt again. Given the agent's
 * own tools, the template keeps only those at the head and renders the others after the history.
 * Without the list, the template renders as before.
 *
 * The list is the request's own `tools`, without the tools configured as deferred (found by
 * `tool_search`, now or in an earlier turn) or appended after a discovery, sorted by name so it
 * does not depend on the binding order; an empty list is not sent. A subagent child gets no
 * discovery state (`configuredToolState` stays empty in `createRun`): a tool its parent discovered
 * counts there as one of its own, as before this patch. Done on the request body, at the HTTP boundary, like
 * `systemTail.ts`. Only for the box (`BOX_ENDPOINTS`): another endpoint's template ignores it.
 */
import { Providers } from '@librechat/agents';
import { BOX_ENDPOINTS } from './systemTail';

type Fetch = (input: unknown, init?: RequestInit) => Promise<Response>;

type ToolDefinitionState = { name: string; defer_loading?: boolean };
type ConfiguredToolState = Record<string, { appended?: true; deferLoading?: boolean }>;

/**
 * The tools that are not the agent's own: still deferred, or discovered in an earlier turn (their
 * `defer_loading` was true before `overrideDeferLoadingForDiscoveredTools`), or appended for that
 * discovery.
 */
export function collectNonBaseToolNames(
  toolDefinitions: readonly ToolDefinitionState[],
  configuredToolState: Readonly<ConfiguredToolState>,
): Set<string> {
  const names = new Set<string>();
  for (const definition of toolDefinitions) {
    if (definition.defer_loading === true) {
      names.add(definition.name);
    }
  }
  for (const [name, state] of Object.entries(configuredToolState)) {
    if (state.appended === true || state.deferLoading === true) {
      names.add(name);
    }
  }
  return names;
}

function toolName(tool: unknown): string | undefined {
  if (tool == null || typeof tool !== 'object') {
    return undefined;
  }
  const { function: fn, name } = tool as { function?: { name?: unknown }; name?: unknown };
  const candidate = fn != null && typeof fn === 'object' ? fn.name : name;
  return typeof candidate === 'string' && candidate !== '' ? candidate : undefined;
}

/** The request body with `base_tool_names`, or undefined to send it as it is. */
function withBaseToolNames(
  body: string,
  nonBaseToolNames: ReadonlySet<string>,
): string | undefined {
  let parsed: { tools?: unknown; chat_template_kwargs?: unknown };
  try {
    parsed = JSON.parse(body);
  } catch {
    return undefined;
  }
  if (!Array.isArray(parsed?.tools) || parsed.tools.length === 0) {
    return undefined;
  }
  const baseToolNames = parsed.tools
    .map(toolName)
    .filter((name): name is string => name !== undefined && !nonBaseToolNames.has(name))
    .sort();
  /** An empty list would send every tool after the history, away from the call format. */
  if (baseToolNames.length === 0) {
    return undefined;
  }
  const existing =
    parsed.chat_template_kwargs != null && typeof parsed.chat_template_kwargs === 'object'
      ? parsed.chat_template_kwargs
      : {};
  return JSON.stringify({
    ...parsed,
    chat_template_kwargs: { ...existing, base_tool_names: baseToolNames },
  });
}

function namingFetch(inner: Fetch, nonBaseToolNames: ReadonlySet<string>): Fetch {
  return (input, init) => {
    const body = init?.body;
    const named = typeof body === 'string' ? withBaseToolNames(body, nonBaseToolNames) : undefined;
    if (named === undefined) {
      return inner(input, init);
    }
    const headers = new Headers(init?.headers);
    headers.delete('content-length');
    return inner(input, { ...init, body: named, headers });
  };
}

/**
 * For the box's endpoint, gives `llmConfig` a `fetch` that names the agent's own tools. Replaces
 * `llmConfig.configuration` with a copy: the agent's own configuration object stays as it is.
 */
export function sendBaseToolNames(
  llmConfig: { configuration?: { fetch?: unknown } },
  {
    provider,
    endpoint,
    nonBaseToolNames,
  }: { provider?: string | null; endpoint?: string | null; nonBaseToolNames: ReadonlySet<string> },
): void {
  if (provider !== Providers.OPENAI || endpoint == null || !BOX_ENDPOINTS.has(endpoint)) {
    return;
  }
  const inner =
    (llmConfig.configuration?.fetch as Fetch | undefined) ?? (globalThis.fetch as Fetch);
  llmConfig.configuration = {
    ...llmConfig.configuration,
    fetch: namingFetch(inner, nonBaseToolNames),
  };
}
