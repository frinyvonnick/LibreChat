import { Constants } from 'librechat-data-provider';

/**
 * Snotra fork: the approval card follows each MCP tool's standard annotations, on every server,
 * instead of a list of tool names. `readOnlyHint: true` never asks. Any other tool asks unless it
 * says both `destructiveHint: false` and `openWorldHint: false`: an absent hint takes the MCP
 * spec default (schema 2025-11-25, `ToolAnnotations`: `readOnlyHint` false, `destructiveHint`
 * true, `openWorldHint` true), so a tool with no hint at all asks too. The `ask`/`allow` rules of
 * `endpoints.agents.toolApproval` stay the exceptions and win.
 *
 * Annotations are hints written by the server (MCP spec, `ToolAnnotations`): they are only
 * trusted because each server is chosen by the user who adds it. They are kept per user, so one
 * user's server never decides for another user's tool of the same name.
 */
export interface MCPToolAnnotations {
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
}

const HINTS = ['readOnlyHint', 'destructiveHint', 'idempotentHint', 'openWorldHint'] as const;

/**
 * The standard hints of one `tools/list` entry, as a spread for a catalog entry. Only boolean
 * values of the four standard hints are kept: the rest of what a server sends is dropped.
 */
export function keepToolAnnotations(tool: { annotations?: unknown }): {
  annotations?: MCPToolAnnotations;
} {
  const raw = tool.annotations;
  if (raw == null || typeof raw !== 'object') {
    return {};
  }
  const annotations: MCPToolAnnotations = {};
  for (const hint of HINTS) {
    const value = (raw as Record<string, unknown>)[hint];
    if (typeof value === 'boolean') {
      annotations[hint] = value;
    }
  }
  return { annotations };
}

/** Whether the annotations call for a card, absent hints taking the MCP spec defaults. */
export function annotationsAskForApproval(annotations: MCPToolAnnotations | undefined): boolean {
  if (annotations?.readOnlyHint === true) {
    return false;
  }
  return annotations?.destructiveHint !== false || annotations?.openWorldHint !== false;
}

/** Model-facing tool name → annotations, per user; `null` records a tool listed without hints. */
const annotationsByUser = new Map<string, Map<string, MCPToolAnnotations | null>>();

/** Record what the catalog says of one MCP tool a run of this user loads. */
export function rememberMCPToolAnnotations(
  userId: string | undefined,
  toolName: string,
  annotations: MCPToolAnnotations | undefined,
): void {
  if (!userId) {
    return;
  }
  let tools = annotationsByUser.get(userId);
  if (tools == null) {
    tools = new Map();
    annotationsByUser.set(userId, tools);
  }
  tools.set(toolName, annotations ?? null);
}

/** Drop every recorded annotation. Test/teardown helper. */
export function forgetMCPToolAnnotations(): void {
  annotationsByUser.clear();
}

/**
 * What the catalog said of one MCP tool for this user: its annotations, `null` for a tool listed
 * without hints, `undefined` for a tool no run of the user loaded from an MCP catalog.
 */
export function recallMCPToolAnnotations(
  userId: string | undefined,
  toolName: string,
): MCPToolAnnotations | null | undefined {
  return userId ? annotationsByUser.get(userId)?.get(toolName) : undefined;
}

export function hasNoHint(annotations: MCPToolAnnotations | null | undefined): boolean {
  return annotations == null || HINTS.every((hint) => annotations[hint] == null);
}

/**
 * Replace what an earlier catalog load said of one server for this user with the catalog just
 * read, so no old value survives for a tool the server lists, nor for one it no longer lists.
 * `serverKey` is the server segment of the model-facing names (`<tool>_mcp_<serverKey>`).
 */
export function replaceMCPServerToolAnnotations(
  userId: string | undefined,
  serverKey: string,
  catalog: Record<string, { annotations?: MCPToolAnnotations }>,
): void {
  if (!userId) {
    return;
  }
  const suffix = `${Constants.mcp_delimiter}${serverKey}`;
  const tools = annotationsByUser.get(userId);
  for (const name of tools?.keys() ?? []) {
    if (name.endsWith(suffix)) {
      tools?.delete(name);
    }
  }
  for (const [name, entry] of Object.entries(catalog)) {
    rememberMCPToolAnnotations(userId, name, entry?.annotations);
  }
}
