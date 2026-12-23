import type { AgentTriggerDeliveryStore } from '../triggers/engine';
import { parseAgentTriggerEnvelope } from '../triggers/envelope';
import { isShutdownInProgress } from '../../app/shutdown';

/**
 * Fork (snotra): once this instance has begun to shut down, its delivery engine claims
 * nothing. In a rolling update the next instance is already up and takes the deliveries;
 * a delivery claimed here would only see its generation refused.
 */
export function closeClaimsDuringShutdown(
  store: AgentTriggerDeliveryStore,
): AgentTriggerDeliveryStore {
  return {
    ...store,
    claimNext: (input) => (isShutdownInProgress() ? Promise.resolve(null) : store.claimNext(input)),
  };
}

/**
 * Fork (snotra): during the shutdown, a delivery of an internal source listed in
 * `shutdownAdmittedSources` is still written to the durable queue, for the next instance to
 * deliver. Any other delivery is refused as before. Requires a queue engine that started here.
 */
export function shutdownAdmissionMethods<Methods>(
  envelope: unknown,
  deps: { methods?: Methods; shutdownAdmittedSources?: ReadonlySet<string> },
  queueEngine: unknown,
): Methods | undefined {
  const { methods, shutdownAdmittedSources } = deps;
  if (
    methods == null ||
    queueEngine == null ||
    shutdownAdmittedSources == null ||
    !isShutdownInProgress()
  ) {
    return undefined;
  }
  let source: { id: string; type: string };
  try {
    source = parseAgentTriggerEnvelope(envelope).event.source;
  } catch {
    return undefined;
  }
  return source.type === 'internal' && shutdownAdmittedSources.has(source.id) ? methods : undefined;
}
