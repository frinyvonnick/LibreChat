import { Constants } from '@librechat/agents';

/**
 * The attached-workspace `bash_tool` is described here, not by the SDK, so it repeats the SDK
 * fork's line: a model ran agent tools as shell commands through `bash_tool` (31/12/2026). It goes
 * in the `command` description, since the tool description is at its advisory length limit.
 */
export const ATTACHED_BASH_NO_AGENT_TOOLS = `This tool exposes no agent tools; to call tools from a script, use \`${Constants.BASH_PROGRAMMATIC_TOOL_CALLING}\` when it is offered.`;
