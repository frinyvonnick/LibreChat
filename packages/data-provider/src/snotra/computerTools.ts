import type { AgentToolOptions } from '../types/tools';

/**
 * Fork (snotra): the tools `execute_code` expands into, each one a box of the agent builder, as
 * an MCP server lists its tools one by one. A box left alone keeps its tool, so an agent that only
 * checks `execute_code` receives what it always did; an unchecked box is stored as
 * `tool_options[<tool>].enabled = false`.
 */
export const COMPUTER_TOOL_NAMES = [
  'read_file',
  'create_file',
  'edit_file',
  'list_workspace_files',
  'search_workspace',
  'bash_tool',
  'run_tools_with_bash',
  'run_tools_with_code',
  'create_worktree',
  'remove_worktree',
] as const;

export type ComputerToolName = (typeof COMPUTER_TOOL_NAMES)[number];

const computerToolNames: ReadonlySet<string> = new Set(COMPUTER_TOOL_NAMES);

/**
 * Only an absent value or `true` keeps the tool. `tool_options` is stored untyped (mongoose
 * `Mixed`), so a value a hand edit left (`"false"`, `null`) withdraws it rather than give back a
 * tool someone unchecked.
 */
export function isComputerToolWithdrawn(
  toolOptions: AgentToolOptions | undefined,
  toolName: string,
): boolean {
  if (!computerToolNames.has(toolName)) return false;
  const enabled = toolOptions?.[toolName]?.enabled;
  return enabled !== undefined && enabled !== true;
}

export function withdrawnComputerTools(toolOptions: AgentToolOptions | undefined): Set<string> {
  return new Set(COMPUTER_TOOL_NAMES.filter((name) => isComputerToolWithdrawn(toolOptions, name)));
}
