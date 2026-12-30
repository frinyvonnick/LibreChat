/**
 * Fork (snotra) tool-search-telemetry: each `tool_search` leaves a log line with its call id, the
 * length of its query and the number of tools it named, never the query nor the result. The SRE
 * agent called it 14 times in a row on 30/12 (run 70648248) and the sink could not say whether
 * the searches came back empty. Tool execution lines also carry the user's Logto `sub` as
 * `user.id`, the one user identifier shared by every service (decision of 30/12).
 */
import { logger } from '@librechat/data-schemas';
import { Constants } from '@librechat/agents';
import type { ToolMessage } from '@librechat/agents/langchain/messages';
import type { LCTool, LCToolRegistry } from '@librechat/agents';
import { createDiscoveredAwareToolSearch } from './toolSearchDiscovered';
import { resolveLogtoSubject, TOOL_SEARCH_RESULT_EVENT } from './toolSearchTelemetry';

const MANAGE_SERVICE = `manage_service${Constants.MCP_DELIMITER}coolify`;
const GET_LOGS = `get_logs${Constants.MCP_DELIMITER}coolify`;
const PRIVATE_QUERY = 'restart service for claire-canary';

function registry(): LCToolRegistry {
  const deferred = (name: string, description: string): LCTool => ({
    name,
    description,
    parameters: { type: 'object', properties: {} },
    defer_loading: true,
  });
  return new Map<string, LCTool>([
    [MANAGE_SERVICE, deferred(MANAGE_SERVICE, 'Start, stop or restart a Coolify service')],
    [GET_LOGS, deferred(GET_LOGS, 'Read the logs of a Coolify application')],
    [Constants.TOOL_SEARCH, { name: Constants.TOOL_SEARCH, allowed_callers: ['direct'] }],
  ]);
}

async function search(args: Record<string, unknown>): Promise<ToolMessage> {
  const toolSearch = createDiscoveredAwareToolSearch({ mode: 'local', toolRegistry: registry() });
  return (await toolSearch.invoke({
    id: 'call_search',
    name: Constants.TOOL_SEARCH,
    args,
    type: 'tool_call',
  })) as ToolMessage;
}

describe('tool_search result line', () => {
  let info: jest.SpyInstance;

  beforeEach(() => {
    info = jest.spyOn(logger, 'info').mockImplementation(() => logger);
  });

  afterEach(() => {
    info.mockRestore();
  });

  function resultLines(): Array<Record<string, unknown>> {
    return info.mock.calls
      .filter(([event]) => event === TOOL_SEARCH_RESULT_EVENT)
      .map(([, record]) => record as Record<string, unknown>);
  }

  it('counts the tools named and measures the query, without the query or the result', async () => {
    const message = await search({ query: PRIVATE_QUERY });

    const found = (JSON.parse(String(message.content)) as { tools: unknown[] }).tools.length;
    expect(found).toBeGreaterThan(0);
    expect(resultLines()).toEqual([
      {
        'event.name': TOOL_SEARCH_RESULT_EVENT,
        'gen_ai.tool.call.id': 'call_search',
        'librechat.tool_search.query_length': PRIVATE_QUERY.length,
        'librechat.tool_search.result_count': found,
        'librechat.tool_search.result_format': 'json',
      },
    ]);
    expect(JSON.stringify(info.mock.calls)).not.toContain('canary');
    expect(JSON.stringify(info.mock.calls)).not.toContain(MANAGE_SERVICE);
  });

  it('says an empty search returned nothing', async () => {
    const message = await search({ query: 'zzzz-nothing-matches' });

    expect(String(message.content)).not.toContain(MANAGE_SERVICE);
    expect(resultLines()).toEqual([
      expect.objectContaining({
        'librechat.tool_search.result_count': 0,
        'librechat.tool_search.query_length': 'zzzz-nothing-matches'.length,
      }),
    ]);
  });
});

describe('resolveLogtoSubject', () => {
  it('reads the Logto sub of a user signed in through OpenID', () => {
    expect(resolveLogtoSubject({ openidId: 'k3x9q2m7v1ab' })).toBe('k3x9q2m7v1ab');
  });

  it.each([
    undefined,
    null,
    {},
    { openidId: '' },
    { openidId: 42 },
    { openidId: '6761f0c2a4b5e8d9f0123456' },
    { openidId: 'claire@example.org' },
  ])('writes unknown without a valid sub: %p', (user) => {
    expect(resolveLogtoSubject(user)).toBe('unknown');
  });
});
