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

export function isComputerToolWithdrawn(
  toolOptions: AgentToolOptions | undefined,
  toolName: string,
): boolean {
  return computerToolNames.has(toolName) && toolOptions?.[toolName]?.enabled === false;
}

export function withdrawnComputerTools(toolOptions: AgentToolOptions | undefined): Set<string> {
  return new Set(COMPUTER_TOOL_NAMES.filter((name) => isComputerToolWithdrawn(toolOptions, name)));
}
