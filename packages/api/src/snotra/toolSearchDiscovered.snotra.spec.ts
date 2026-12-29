/**
 * Fork (snotra) tool-search-discovered: a tool found by `tool_search` on one turn is bound
 * directly from the next turn on (`overrideDeferLoadingForDiscoveredTools`), and the SDK search
 * only looks at deferred tools. Without the fork, the same search on turn 2 no longer finds it,
 * and the model concludes the tool has disappeared (agent SRE, prod, 29/12).
 */
import { logger } from '@librechat/data-schemas';
import { Constants, Providers } from '@librechat/agents';
import type { ToolMessage } from '@librechat/agents/langchain/messages';
import type { LCTool, LCToolRegistry } from '@librechat/agents';
import {
  createRun,
  extractDiscoveredToolsFromHistory,
  overrideDeferLoadingForDiscoveredTools,
} from '~/agents/run';
import { createDiscoveredAwareToolSearch } from './toolSearchDiscovered';

const MANAGE_SERVICE = `manage_service${Constants.MCP_DELIMITER}coolify`;
const GET_LOGS = `get_logs${Constants.MCP_DELIMITER}coolify`;
const LIST_PROJECTS = `list_projects${Constants.MCP_DELIMITER}coolify`;
const RESTART_SCRIPT = 'restart_service_script';
const QUERY = 'restart service';

type SearchedTool = { name: string; status?: string; note?: string };
type SearchOutput = {
  found?: number;
  tools?: SearchedTool[];
  notes?: string[];
  tools_by_server?: Record<string, SearchedTool[]>;
};

function mcpTool(name: string, description: string): LCTool {
  return {
    name,
    description,
    parameters: { type: 'object', properties: { uuid: { type: 'string' } } },
    defer_loading: true,
  };
}

/** The SRE agent's registry as `buildToolClassification` leaves it: Coolify tools deferred. */
function sreRegistry(): LCToolRegistry {
  return new Map<string, LCTool>([
    [MANAGE_SERVICE, mcpTool(MANAGE_SERVICE, 'Start, stop or restart a Coolify service')],
    [GET_LOGS, mcpTool(GET_LOGS, 'Read the logs of a Coolify application')],
    [LIST_PROJECTS, mcpTool(LIST_PROJECTS, 'List the Coolify projects')],
    [
      RESTART_SCRIPT,
      {
        name: RESTART_SCRIPT,
        description: 'Restart a Coolify service from a script',
        allowed_callers: ['code_execution'],
      },
    ],
    [Constants.TOOL_SEARCH, { name: Constants.TOOL_SEARCH, allowed_callers: ['direct'] }],
  ]);
}

async function search(
  registry: LCToolRegistry,
  args: Record<string, unknown>,
): Promise<{ message: ToolMessage; output: SearchOutput; references: string[] }> {
  const toolSearch = createDiscoveredAwareToolSearch({ mode: 'local', toolRegistry: registry });
  const message = (await toolSearch.invoke({
    id: 'call_search',
    name: Constants.TOOL_SEARCH,
    args,
    type: 'tool_call',
  })) as ToolMessage;
  const artifact = message.artifact as { tool_references?: Array<{ tool_name: string }> };
  return {
    message,
    output: JSON.parse(String(message.content)) as SearchOutput,
    references: (artifact.tool_references ?? []).map((ref) => ref.tool_name),
  };
}

/** Turn 1 discovers `manage_service`; turn 2 starts the way `createRun` starts it. */
async function discoverThenStartTurnTwo(): Promise<LCToolRegistry> {
  const registry = sreRegistry();
  const turnOne = await search(registry, { query: QUERY });
  expect(turnOne.output.tools?.find((tool) => tool.name === MANAGE_SERVICE)?.status).toBe('loaded');
  const discovered = extractDiscoveredToolsFromHistory([turnOne.message]);
  overrideDeferLoadingForDiscoveredTools(registry, discovered);
  expect(registry.get(MANAGE_SERVICE)?.defer_loading).toBe(false);
  return registry;
}

describe('tool_search on the turn after a discovery', () => {
  it('still finds the discovered tool, once, marked already available', async () => {
    const registry = await discoverThenStartTurnTwo();

    const turnTwo = await search(registry, { query: QUERY });

    const hits = (turnTwo.output.tools ?? []).filter((tool) => tool.name === MANAGE_SERVICE);
    expect(hits).toHaveLength(1);
    expect(hits[0].status).toBe('already_loaded');
    expect(hits[0].note).toBe('already available: call it directly');
    expect(turnTwo.output.found).toBe(turnTwo.output.tools?.length);
    expect(turnTwo.references).not.toContain(MANAGE_SERVICE);
  });

  it('lists the discovered tool with its server, marked already available', async () => {
    const registry = await discoverThenStartTurnTwo();

    const listing = await search(registry, { query: '', mcp_server: 'coolify' });

    const coolify = listing.output.tools_by_server?.coolify ?? [];
    expect(coolify.map((tool) => tool.name).sort()).toEqual(
      [GET_LOGS, LIST_PROJECTS, MANAGE_SERVICE].sort(),
    );
    expect(coolify.find((tool) => tool.name === MANAGE_SERVICE)).toMatchObject({
      status: 'already_loaded',
      note: 'already available: call it directly',
    });
    expect(coolify.find((tool) => tool.name === GET_LOGS)?.status).toBeUndefined();
  });

  it('does not call a server with only loaded tools empty', async () => {
    const registry = sreRegistry();
    overrideDeferLoadingForDiscoveredTools(
      registry,
      new Set([MANAGE_SERVICE, GET_LOGS, LIST_PROJECTS]),
    );

    const turnTwo = await search(registry, { query: QUERY, mcp_server: 'coolify' });

    expect(turnTwo.output.notes ?? []).toEqual([]);
    expect(turnTwo.output.tools?.find((tool) => tool.name === MANAGE_SERVICE)?.status).toBe(
      'already_loaded',
    );
    expect(turnTwo.references).toEqual([]);
  });

  it('never offers a loaded tool the model may only call from code', async () => {
    const registry = await discoverThenStartTurnTwo();

    const turnTwo = await search(registry, { query: QUERY });

    expect((turnTwo.output.tools ?? []).map((tool) => tool.name)).not.toContain(RESTART_SCRIPT);
  });
});

describe('tool_search with loaded tools that match too', () => {
  it('keeps every max_results slot for the deferred tools, and lists the loaded ones on top', async () => {
    const loaded = (name: string): LCTool => ({
      ...mcpTool(name, 'Search the files of a project'),
      defer_loading: false,
    });
    const DEFERRED_FILE_TOOL = `upload_file${Constants.MCP_DELIMITER}drive`;
    const registry: LCToolRegistry = new Map<string, LCTool>([
      [
        `find_file${Constants.MCP_DELIMITER}drive`,
        loaded(`find_file${Constants.MCP_DELIMITER}drive`),
      ],
      [
        `file_search${Constants.MCP_DELIMITER}drive`,
        loaded(`file_search${Constants.MCP_DELIMITER}drive`),
      ],
      [
        `read_file${Constants.MCP_DELIMITER}drive`,
        loaded(`read_file${Constants.MCP_DELIMITER}drive`),
      ],
      [DEFERRED_FILE_TOOL, mcpTool(DEFERRED_FILE_TOOL, 'Upload a file to a project')],
      [Constants.TOOL_SEARCH, { name: Constants.TOOL_SEARCH, allowed_callers: ['direct'] }],
    ]);

    const result = await search(registry, { query: 'file project', max_results: 3 });

    expect(result.references).toEqual([DEFERRED_FILE_TOOL]);
    const tools = result.output.tools ?? [];
    expect(tools.find((tool) => tool.name === DEFERRED_FILE_TOOL)?.status).toBe('loaded');
    const already = tools.filter((tool) => tool.status === 'already_loaded');
    expect(already).toHaveLength(3);
    expect(already.every((tool) => tool.note === 'already available: call it directly')).toBe(true);
    expect(result.output.found).toBe(4);
  });
});

describe('a discovered tool the turn cannot restore', () => {
  afterEach(() => jest.restoreAllMocks());

  it('leaves a log line with its name and its server', async () => {
    const warn = jest.spyOn(logger, 'warn').mockImplementation(() => logger);
    /** Coolify's server is down this turn: its tools are absent from the registry. */
    const registry: LCToolRegistry = new Map([
      [GET_LOGS.replace('coolify', 'memos'), mcpTool(GET_LOGS.replace('coolify', 'memos'), 'x')],
      [Constants.TOOL_SEARCH, { name: Constants.TOOL_SEARCH, allowed_callers: ['direct'] }],
    ]);
    const history = (await search(sreRegistry(), { query: QUERY })).message;

    await createRun({
      agents: [
        {
          id: 'sre',
          name: 'sre',
          provider: Providers.OPENAI,
          endpoint: Providers.OPENAI,
          instructions: 'You are sre.',
          tools: [],
          maxContextTokens: 100_000,
          model_parameters: { model: 'gpt-4o', apiKey: 'test' },
          hasDeferredTools: true,
          toolDefinitions: [{ name: Constants.TOOL_SEARCH }],
          toolRegistry: registry,
        },
      ] as never,
      messages: [history],
      signal: new AbortController().signal,
      streaming: true,
      streamUsage: true,
    });

    const lines = warn.mock.calls.map((call) => String(call[0]));
    const line = lines.find((text) => text.includes(MANAGE_SERVICE));
    expect(line).toBeDefined();
    expect(line).toContain('server "coolify"');
    expect(line).toContain('agent "sre"');
  });
});
