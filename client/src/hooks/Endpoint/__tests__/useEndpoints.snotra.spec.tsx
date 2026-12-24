import { renderHook } from '@testing-library/react';
import { EModelEndpoint } from 'librechat-data-provider';
import type { Agent, TEndpointsConfig, TStartupConfig } from 'librechat-data-provider';
import {
  __resetLocaleForTests,
  __setLocaleLoaderForTests,
  changeLanguageSafely,
} from '~/locales/i18n';
import { useEndpoints } from '../useEndpoints';

jest.mock('~/data-provider', () => ({
  useModelCatalog: () => ({ data: {}, endpointQueries: {}, isLoading: false }),
  useGetEndpointsQuery: () => ({ data: ['agents', 'openAI'] }),
}));
jest.mock('~/hooks', () => ({
  useHasAccess: () => true,
  useShowMarketplace: () => false,
}));

const agents = [{ id: 'agent_1', name: 'Snotra' }] as Agent[];
const endpointsConfig = {
  agents: { order: 0 },
  openAI: { order: 1 },
} as unknown as TEndpointsConfig;
const startupConfig = { interface: { modelSelect: true } } as unknown as TStartupConfig;

const labelOf = (value: string) => {
  const { result } = renderHook(() => useEndpoints({ agents, endpointsConfig, startupConfig }));
  return result.current.mappedEndpoints.find((endpoint) => endpoint.value === value)?.label;
};
const agentsLabel = () => labelOf(EModelEndpoint.agents);

/** Fork (snotra): upstream writes the agents group in English in `alternateName`. */
describe('useEndpoints agents group label (snotra)', () => {
  afterEach(async () => {
    await changeLanguageSafely('en');
  });

  it('keeps « My Agents » in English', () => {
    expect(agentsLabel()).toBe('My Agents');
  });

  it('names the agents group « Mes agents » in French', async () => {
    __resetLocaleForTests('fr');
    const restore = __setLocaleLoaderForTests('fr', async () => ({ default: {} }));
    try {
      await changeLanguageSafely('fr');
      expect(agentsLabel()).toBe('Mes agents');
    } finally {
      restore();
    }
  });

  it('leaves the other groups their upstream name', async () => {
    __resetLocaleForTests('fr');
    const restore = __setLocaleLoaderForTests('fr', async () => ({ default: {} }));
    try {
      await changeLanguageSafely('fr');
      expect(labelOf(EModelEndpoint.openAI)).toBe('OpenAI');
    } finally {
      restore();
    }
  });
});
