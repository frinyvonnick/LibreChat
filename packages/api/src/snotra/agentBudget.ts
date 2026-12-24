/**
 * Fork (snotra) agent-budget: an agent at the end of its budget answers instead of failing.
 *
 * The SDK fork (`frinyvonnick/agents`, from `v4.2.31-snotra.2`) makes the last model call of an
 * agent with `finalAnswerAtLimit` go out without tools, and stops a subagent past its
 * `timeLimitMs` the same way. This module turns `snotra.agentBudget` of librechat.yaml into those
 * settings, on every agent of the run: the root agents, named subagents, graph members, and
 * subagents resolved on demand (their resolver is wrapped). Without the block the run stays as
 * upstream builds it.
 */
import type { TAgentBudgetConfig } from 'librechat-data-provider';
import type { AppConfig } from '@librechat/data-schemas';

/** `snotra.agentBudget` of librechat.yaml, checked at load by `agentBudgetConfigSchema`. */
export type AgentBudgetSettings = TAgentBudgetConfig;

const MILLISECONDS_PER_SECOND = 1000;

interface BudgetAgentInputs {
  finalAnswerAtLimit?: { instruction?: string };
  subagentConfigs?: BudgetSubagentEntry[];
}

interface BudgetSubagentEntry {
  timeLimitMs?: number;
  agentInputs?: BudgetAgentInputs;
  agents?: BudgetAgentInputs[];
  resolveAgentInputs?: (context: never) => Promise<BudgetAgentInputs>;
}

/**
 * Resolvers this module wrapped. An entry reached twice (one config shared by two agents, or a
 * graph config the budget is applied to again) keeps its one wrapper, so a resolution does not
 * run the budget twice over nested wrappers.
 */
const wrappedResolvers = new WeakSet<object>();

export function readAgentBudget(
  appConfig: Pick<AppConfig, 'config'> | null | undefined,
): AgentBudgetSettings | undefined {
  return appConfig?.config?.snotra?.agentBudget;
}

function applyToAgent(
  agent: BudgetAgentInputs | undefined,
  budget: AgentBudgetSettings,
  seen: Set<object>,
): void {
  if (agent == null || seen.has(agent)) {
    return;
  }
  seen.add(agent);
  if (budget.finalAnswerAtLimit === true) {
    agent.finalAnswerAtLimit ??= {};
  }
  for (const entry of agent.subagentConfigs ?? []) {
    if (budget.subagentTimeLimitSeconds != null) {
      entry.timeLimitMs ??= budget.subagentTimeLimitSeconds * MILLISECONDS_PER_SECOND;
    }
    applyToAgent(entry.agentInputs, budget, seen);
    for (const member of entry.agents ?? []) {
      applyToAgent(member, budget, seen);
    }
    const resolve = entry.resolveAgentInputs;
    if (resolve != null && !wrappedResolvers.has(resolve)) {
      const wrapped = async (context: never): Promise<BudgetAgentInputs> => {
        const inputs = await resolve(context);
        applyToAgent(inputs, budget, new Set());
        return inputs;
      };
      wrappedResolvers.add(wrapped);
      entry.resolveAgentInputs = wrapped;
    }
  }
}

/**
 * Sets the budget on every agent of `graphConfig`, in place; does nothing without a budget. A
 * legacy graph config, which has no `agents`, is left alone.
 */
export function applyAgentBudget(
  graphConfig: object,
  budget: AgentBudgetSettings | undefined,
): void {
  if (budget == null || !('agents' in graphConfig) || !Array.isArray(graphConfig.agents)) {
    return;
  }
  const seen = new Set<object>();
  for (const agent of graphConfig.agents as unknown[]) {
    applyToAgent(agent as BudgetAgentInputs, budget, seen);
  }
}
