import type { AgentToolOptions } from '../types/tools';
import {
  COMPUTER_TOOL_NAMES,
  isComputerToolWithdrawn,
  withdrawnComputerTools,
} from './computerTools';

/** Fork (snotra): one box per tool of the PC, as an MCP server lists its tools one by one. */
describe('the tools of the PC an agent receives', () => {
  it('lists every tool `execute_code` expands into, commands included', () => {
    expect(COMPUTER_TOOL_NAMES).toEqual(
      expect.arrayContaining([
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
      ]),
    );
  });

  it('keeps every tool when nothing is unchecked, as `execute_code` alone did', () => {
    expect(withdrawnComputerTools(undefined).size).toBe(0);
    expect(withdrawnComputerTools({ bash_tool: { run_in_background: false } }).size).toBe(0);
  });

  it('withdraws only the unchecked tools of the PC', () => {
    const toolOptions = {
      bash_tool: { enabled: false },
      search_workspace: { enabled: false },
      read_file: { enabled: true },
      web_search: { enabled: false },
    };
    expect([...withdrawnComputerTools(toolOptions)].sort()).toEqual([
      'bash_tool',
      'search_workspace',
    ]);
    expect(isComputerToolWithdrawn(toolOptions, 'bash_tool')).toBe(true);
    expect(isComputerToolWithdrawn(toolOptions, 'read_file')).toBe(false);
    expect(isComputerToolWithdrawn(toolOptions, 'web_search')).toBe(false);
  });

  it.each([['false'], [null], [0], ['true']])(
    'withdraws a tool whose stored value is %p, which only a hand edit can leave',
    (enabled) => {
      const toolOptions = { bash_tool: { enabled } } as unknown as AgentToolOptions;
      expect(isComputerToolWithdrawn(toolOptions, 'bash_tool')).toBe(true);
    },
  );
});
