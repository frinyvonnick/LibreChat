import { renderHook } from '@testing-library/react';
import { EModelEndpoint } from 'librechat-data-provider';
import {
  __resetLocaleForTests,
  __setLocaleLoaderForTests,
  changeLanguageSafely,
} from '~/locales/i18n';
import useMentions from '../useMentions';

jest.mock('~/data-provider', () => ({
  useGetPresetsQuery: () => ({ data: [], isLoading: false }),
  useGetEndpointsQuery: (opts?: { select?: (data: Record<string, unknown>) => unknown }) => {
    const endpoints = { agents: { order: 0 }, openAI: { order: 1 } };
    return { data: opts?.select ? opts.select(endpoints) : endpoints, isLoading: false };
  },
  useListAgentsQuery: () => ({ data: [], isLoading: false }),
  useModelCatalog: () => ({ data: {}, isLoading: false }),
  useGetStartupConfig: () => ({
    data: { interface: { modelSelect: true, presets: false } },
    isLoading: false,
  }),
}));
jest.mock('~/hooks/Agents/specs', () => ({ __esModule: true, default: () => [] }));
jest.mock('~/hooks/useCatalogWarmup', () => ({ useCatalogReady: () => true }));
jest.mock('~/hooks/Roles/useHasAccess', () => ({ __esModule: true, default: () => true }));
jest.mock('~/components/Endpoints', () => ({ EndpointIcon: () => null }));

const labelOf = (options: ReturnType<typeof useMentions>['options'], value: string) =>
  options.find((option) => option.type === 'endpoint' && option.value === value)?.label;
const agentsLabel = (options: ReturnType<typeof useMentions>['options']) =>
  labelOf(options, EModelEndpoint.agents);

/** Fork (snotra): upstream writes the agents group in English in `alternateName`. */
describe('useMentions agents group label (snotra)', () => {
  afterEach(async () => {
    await changeLanguageSafely('en');
  });

  it('keeps « My Agents » in English', () => {
    const { result } = renderHook(() => useMentions());
    expect(agentsLabel(result.current.options)).toBe('My Agents');
  });

  it('names the agents group « Mes agents » in French', async () => {
    __resetLocaleForTests('fr');
    const restore = __setLocaleLoaderForTests('fr', async () => ({ default: {} }));
    try {
      await changeLanguageSafely('fr');
      const { result } = renderHook(() => useMentions());
      expect(agentsLabel(result.current.options)).toBe('Mes agents');
    } finally {
      restore();
    }
  });

  it('leaves the other groups their upstream name', async () => {
    __resetLocaleForTests('fr');
    const restore = __setLocaleLoaderForTests('fr', async () => ({ default: {} }));
    try {
      await changeLanguageSafely('fr');
      const { result } = renderHook(() => useMentions());
      expect(labelOf(result.current.options, EModelEndpoint.openAI)).toBe('OpenAI');
    } finally {
      restore();
    }
  });
});
