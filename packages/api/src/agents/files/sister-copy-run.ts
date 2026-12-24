import type { AgentInputs, GenericTool, SubagentConfig } from '@librechat/agents';
import { LIST_RUN_FILES_TOOL, PUBLISH_ARTIFACT_TOOL } from './runtime';
import { READ_RUN_FILE_TOOL } from './read-tool';

/**
 * Fork (snotra), feature sister-copy-file: a copy of an agent that shares its files keeps the
 * run-file tools. `run.ts` calls this by one line.
 */

/** The run-file tools a shared run gives an agent among its graph tools. */
const RUN_FILE_TOOL_NAMES = new Set([
  LIST_RUN_FILES_TOOL,
  PUBLISH_ARTIFACT_TOOL,
  READ_RUN_FILE_TOOL,
]);

/**
 * The SDK drops every graph tool of a `self` entry, so a copy lost the run-file tools and could
 * not publish its output. With a shared run, the copy gets its inputs explicitly, as a non-`self`
 * entry of the same type, with the run-file tools as its only graph tools (never
 * `ask_user_question`). Its subagents stay what upstream decided: the explicit ones when it
 * nests, none otherwise, never a copy of itself. Called before the entry is sealed, so the copy's
 * cache identity includes these tools.
 */
export function giveSelfCopyRunFileTools(
  selfConfig: SubagentConfig | undefined,
  agentInput: AgentInputs,
): void {
  if (selfConfig == null) return;
  const graphTools = (agentInput as AgentInputs & { graphTools?: GenericTool[] }).graphTools;
  const runFileTools = graphTools?.filter((entry) => RUN_FILE_TOOL_NAMES.has(entry.name));
  if (runFileTools == null || runFileTools.length === 0) return;
  const inputs = selfConfig.agentInputs ?? agentInput;
  selfConfig.self = false;
  selfConfig.agentInputs = {
    ...inputs,
    // Its own shell: sealing writes the copy's cache key there, never into the parent's options.
    clientOptions: { ...(inputs.clientOptions ?? {}) },
    graphTools: runFileTools,
    compactionSemanticIndex: undefined,
  } as AgentInputs;
}
