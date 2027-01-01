import type { TStartupConfig } from 'librechat-data-provider';

/**
 * Fork (snotra) sre-espace-persistant: the agents the builder may offer `agent-user`. While the
 * startup config loads, none: the reservation is not known yet, and the server would refuse a new
 * agent saved in `agent-user` anyway. Once loaded without `snotra.statefulCode`, upstream's
 * behaviour stands (`undefined`).
 */
export function agentUserAgentIdsOf(
  startupConfig: Pick<TStartupConfig, 'statefulCodeAgentUserAgentIds'> | null | undefined,
): readonly string[] | undefined {
  return startupConfig == null ? [] : startupConfig.statefulCodeAgentUserAgentIds;
}
