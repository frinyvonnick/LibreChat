import { isComputerToolWithdrawn, withdrawnComputerTools } from 'librechat-data-provider';
import type { LCTool, LCToolRegistry, ToolCallRequest, ToolExecuteResult } from '@librechat/agents';
import type { Agent, AgentToolOptions } from 'librechat-data-provider';

/**
 * Fork (snotra): takes the tools of the PC an agent's builder left unchecked out of its tool
 * definitions and its registry, wherever they were registered from (`execute_code`, the skill
 * catalog). The machine's operations stay as they are: the access mode keeps reading the machine.
 */
export function withdrawComputerTools({
  toolDefinitions,
  toolRegistry,
  toolOptions,
}: {
  toolDefinitions: LCTool[] | undefined;
  toolRegistry: LCToolRegistry | undefined;
  toolOptions: AgentToolOptions | undefined;
}): LCTool[] | undefined {
  const withdrawn = withdrawnComputerTools(toolOptions);
  if (withdrawn.size === 0) return toolDefinitions;
  for (const name of withdrawn) toolRegistry?.delete(name);
  return toolDefinitions?.filter(({ name }) => !withdrawn.has(name));
}

/**
 * Fork (snotra): refuses a call to a tool of the PC the executing agent does not have, before
 * anything is loaded or run. The model can name a tool it was never offered.
 */
export function refuseWithdrawnComputerTool(
  toolCall: ToolCallRequest,
  agent: Pick<Agent, 'tool_options'> | undefined,
): ToolExecuteResult | undefined {
  if (!isComputerToolWithdrawn(agent?.tool_options, toolCall.name)) return undefined;
  return {
    toolCallId: toolCall.id,
    status: 'error',
    content: '',
    errorMessage: `The tool "${toolCall.name}" is not available to this agent.`,
  };
}
