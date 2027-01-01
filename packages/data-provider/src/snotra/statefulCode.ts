import { z } from 'zod';
import type { StatefulCodeEnvironment } from '../stateful-code';
import { resolveAllowedStatefulCodeEnvironments } from '../stateful-code';

/**
 * Fork (snotra) sre-espace-persistant: `snotra.statefulCode.agentUserAgentIds` reserves the
 * `agent-user` scope to the agents it lists. Upstream picks a new agent's scope as the account
 * preference if allowed, else the first allowed scope in the fixed order `user`, `agent-user`,
 * `conversation`: allowing `agent-user` for one agent would make it every new agent's default.
 * With the list set, no other agent is offered, saved or run in `agent-user`, and a new agent,
 * which has no id yet, never is. Without it, upstream's behaviour stands.
 */
export const statefulCodeConfigSchema = z
  .object({ agentUserAgentIds: z.array(z.string().min(1)).min(1) })
  .strict();

export type TStatefulCodeConfig = z.infer<typeof statefulCodeConfigSchema>;

/** The deployment's allowed scopes, in upstream's order, less `agent-user` for an unlisted agent. */
export function resolveAgentStatefulCodeEnvironments(
  configured: readonly StatefulCodeEnvironment[] | null | undefined,
  agentId: string | null | undefined,
  agentUserAgentIds: readonly string[] | null | undefined,
): StatefulCodeEnvironment[] {
  const allowed = resolveAllowedStatefulCodeEnvironments(configured);
  if (agentUserAgentIds == null || (agentId != null && agentUserAgentIds.includes(agentId))) {
    return allowed;
  }
  return allowed.filter((environment) => environment !== 'agent-user');
}

/** Upstream's `resolveStatefulCodeEnvironment` for an agent not saved yet, under the reservation. */
export function resolveNewAgentStatefulCodeEnvironment(
  preferred: StatefulCodeEnvironment | null | undefined,
  configured: readonly StatefulCodeEnvironment[] | null | undefined,
  agentUserAgentIds: readonly string[] | null | undefined,
): StatefulCodeEnvironment | undefined {
  const allowed = resolveAgentStatefulCodeEnvironments(configured, undefined, agentUserAgentIds);
  return preferred != null && allowed.includes(preferred) ? preferred : allowed[0];
}
