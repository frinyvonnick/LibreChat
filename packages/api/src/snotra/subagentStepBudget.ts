/**
 * Fork (snotra) subagent-step-budget: a subagent is told, like the root turn, that its tool
 * rounds are running out.
 *
 * Upstream's step-budget hook (`~/agents/stepBudget`) counts the root turn's rounds against the
 * root `recursionLimit`, with one counter for the whole run. It skips subagent-scoped batches on
 * purpose: counted there, a child's rounds would eat the root budget, and the child's own limit
 * is not the root one. That reason holds, so the upstream hook stays as it is. This second hook
 * takes only the batches upstream skips, keeps one counter per child execution, and counts them
 * against the limit the SDK gives that child: `maxTurns * SUBAGENT_RECURSION_MULTIPLIER`.
 */
import type { TAgentsEndpoint } from 'librechat-data-provider';
import type { HookCallback } from '@librechat/agents';
import {
  remainingToolRounds,
  buildBudgetNotice,
  WARN_AT_REMAINING_ROUNDS,
} from '~/agents/stepBudget';
import { resolveSubagentMaxTurns, SUBAGENT_RECURSION_MULTIPLIER } from '~/agents/config';

export interface SubagentStepBudgetHookOptions {
  /** The graph `recursionLimit` the SDK gives a child run of this agent. */
  resolveRecursionLimit: (agentId: string) => number;
}

/**
 * Run-scoped `PostToolBatch` hook for subagent batches. The SDK shares the run's hook registry
 * with every child graph and injects a child's `additionalContext` before that child's next
 * model call, so the notice reaches the child that needs it, not its parent.
 *
 * One counter per execution, keyed by the child run of the last `executionContext.ancestry`
 * entry. Not by `hookSessionId`: the SDK gives every child the parent's run there, so two copies
 * of one agent, at once or one after the other, would share a count. `hookSessionId`, then the
 * run, are only the fallback for an event without lineage. The agent id joins the key because
 * the members of a graph subagent share one execution; each is counted against its own share,
 * the SDK's `memberRecursionLimit`.
 */
export function createSubagentStepBudgetHook({
  resolveRecursionLimit,
}: SubagentStepBudgetHookOptions): HookCallback<'PostToolBatch'> {
  const roundsUsedByExecution = new Map<string, number>();

  return async (input) => {
    const agentId = input.agentId;
    if (agentId == null || input.entries.length === 0) {
      return {};
    }
    const ancestry = input.executionContext?.ancestry ?? [];
    const execution =
      ancestry[ancestry.length - 1]?.subagentRunId ??
      input.executionContext?.hookSessionId ??
      input.runId;
    const executionKey = `${execution}\u0000${agentId}`;
    const roundsUsed = (roundsUsedByExecution.get(executionKey) ?? 0) + 1;
    roundsUsedByExecution.set(executionKey, roundsUsed);
    const remaining = remainingToolRounds(resolveRecursionLimit(agentId), roundsUsed);
    if (remaining > WARN_AT_REMAINING_ROUNDS) {
      return {};
    }
    return { additionalContext: buildBudgetNotice(remaining) };
  };
}

/** The parts of a run agent that say how far its child runs may go, and who its children are. */
interface AgentLimitNode {
  id?: string;
  recursion_limit?: number;
  subagentAgentConfigs?: readonly (AgentLimitNode | null | undefined)[];
  lazySubagentConfigs?: readonly (AgentLimitNode | null | undefined)[];
  subagentGraphConfigs?: readonly { memberConfigs: readonly AgentLimitNode[] }[];
}

/**
 * Maps an agent id to the `recursionLimit` of its child runs, over the whole subagent tree of
 * the run: named subagents, subagents loaded on demand (their descriptor carries the
 * `recursion_limit` the SDK reads) and graph members. A copy of an agent runs under that agent's
 * id. An agent the tree does not hold gets the default limit, as `resolveSubagentMaxTurns` does.
 */
export function createSubagentRecursionLimitResolver(
  agents: readonly AgentLimitNode[],
  agentsEConfig: Partial<TAgentsEndpoint> | undefined,
): (agentId: string) => number {
  const byId = new Map<string, AgentLimitNode>();
  const pending: (AgentLimitNode | null | undefined)[] = [...agents];
  for (let index = 0; index < pending.length; index++) {
    const agent = pending[index];
    if (agent?.id == null || byId.has(agent.id)) {
      continue;
    }
    byId.set(agent.id, agent);
    pending.push(...(agent.subagentAgentConfigs ?? []), ...(agent.lazySubagentConfigs ?? []));
    for (const graph of agent.subagentGraphConfigs ?? []) {
      pending.push(...graph.memberConfigs);
    }
  }
  return (agentId) =>
    resolveSubagentMaxTurns(agentsEConfig, byId.get(agentId)) * SUBAGENT_RECURSION_MULTIPLIER;
}
