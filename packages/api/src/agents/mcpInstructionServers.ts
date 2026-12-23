import { isEphemeralAgentId } from 'librechat-data-provider';
import type { TEphemeralAgent } from 'librechat-data-provider';

/**
 * The MCP servers the browser's selection names for this agent's instructions, or undefined
 * when the agent's own tools must name them.
 *
 * The selection (`ephemeralAgent.mcp`) is the conversation's MCP menu state, sent with every
 * request. It declares an ephemeral agent's servers. A saved agent's tools are its own and the
 * selection does not change them, so its servers come from those tools: the instructions then
 * match the tools at every turn, and the system message, which the prompt cache of an
 * OpenAI-compatible endpoint keys on, does not move when the selection changes between turns.
 */
export function clientMCPSelectionFor(
  agentId: string | undefined,
  ephemeralAgent: TEphemeralAgent | null | undefined,
): string[] | undefined {
  if (!isEphemeralAgentId(agentId)) {
    return undefined;
  }
  return ephemeralAgent?.mcp?.length ? ephemeralAgent.mcp : undefined;
}

/** An error class name as JavaScript spells it; anything else is not logged. */
const ERROR_NAME_PATTERN = /^[A-Za-z_$][\w$]*$/;

/**
 * The class of a failed MCP instructions lookup, fit for a log line: the error's name only.
 * Upstream (#14425) keeps the message out of this log, since it may echo content; the name
 * still tells a timeout from a connection or configuration failure, which the bare line did
 * not, so the block the failure drops from the system message can be traced.
 */
export function describeInstructionsLookupError(error: unknown): string {
  if (!(error instanceof Error)) {
    return 'UnknownError';
  }
  return ERROR_NAME_PATTERN.test(error.name) ? error.name : 'Error';
}
