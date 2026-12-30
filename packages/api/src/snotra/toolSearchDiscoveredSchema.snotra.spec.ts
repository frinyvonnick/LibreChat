/**
 * Fork (snotra) tool-search-discovered: the discovered-aware search is a structured tool only
 * because the SDK's search takes an object. If that schema ever accepted strings only,
 * `tool()` would build an unstructured tool; the fork refuses it instead of passing it off.
 */
import { createDiscoveredAwareToolSearch } from './toolSearchDiscovered';

jest.mock('@librechat/agents', () => ({
  ...jest.requireActual('@librechat/agents'),
  createToolSearch: () =>
    new (jest.requireActual('@langchain/core/tools').DynamicStructuredTool)({
      name: 'tool_search',
      description: 'search',
      schema: { type: 'string' } as never,
      func: async () => '',
    }),
}));

describe('the discovered-aware tool search (fork snotra)', () => {
  it('refuses a search whose schema would make it unstructured', () => {
    expect(() => createDiscoveredAwareToolSearch({ toolRegistry: new Map() })).toThrow(
      'not a structured tool',
    );
  });
});
