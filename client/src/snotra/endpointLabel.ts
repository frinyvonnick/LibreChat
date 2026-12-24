import { EModelEndpoint, alternateName } from 'librechat-data-provider';
import type { TranslationKeys } from '~/hooks/useLocalize';

/**
 * Fork (snotra): an endpoint's label in the model menu and the @ menu. Upstream writes the
 * agents group in English in `alternateName` (« My Agents »), never translated; here it goes
 * through the fork's strings, so the French interface reads « Mes agents ».
 */
export function getEndpointLabel(
  endpoint: string,
  localize: (key: TranslationKeys) => string,
): string {
  if (endpoint === EModelEndpoint.agents) {
    return localize('com_ui_agents_endpoint');
  }
  return (alternateName as Record<string, string | undefined>)[endpoint] || endpoint;
}
