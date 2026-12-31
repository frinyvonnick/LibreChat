/**
 * Fork (snotra) mcp-error-lines: an MCP error line names its server (`serverName`) and its
 * conversation (`conversationId`), so the SRE agent and OTel can tie a failure to a turn
 * without guessing from the time.
 */
jest.mock('@librechat/data-schemas', () => ({
  ...jest.requireActual('@librechat/data-schemas'),
  logger: { debug: jest.fn(), error: jest.fn(), info: jest.fn(), warn: jest.fn() },
  getTenantId: jest.fn(),
}));

jest.mock('@librechat/api', () => ({
  ...jest.requireActual('@librechat/api'),
  sendEvent: jest.fn(),
  isMCPDomainAllowed: jest.fn(() => Promise.resolve(true)),
  GenerationJobManager: { emitChunk: jest.fn() },
}));

jest.mock('./Config', () => ({
  loadCustomConfig: jest.fn(),
  getAppConfig: jest.fn(() => Promise.resolve({})),
}));

jest.mock('~/config', () => ({
  getMCPManager: jest.fn(),
  getFlowStateManager: jest.fn(),
  getOAuthReconnectionManager: jest.fn(),
  getMCPServersRegistry: jest.fn(() => ({
    getOAuthServers: jest.fn(() => Promise.resolve(new Set())),
    getAllServerConfigs: jest.fn(() => Promise.resolve({})),
    getServerConfig: jest.fn(() => Promise.resolve(null)),
    ensureConfigServers: jest.fn(() => Promise.resolve({})),
    resolveAllowlists: jest.fn(() =>
      Promise.resolve({ allowedDomains: null, allowedAddresses: null, useSSRFProtection: true }),
    ),
  })),
}));

jest.mock('~/cache', () => ({ getLogStores: jest.fn(() => ({})) }));

jest.mock('~/models', () => ({
  findToken: jest.fn(),
  createToken: jest.fn(),
  updateToken: jest.fn(),
  deleteTokens: jest.fn(),
  getRoleByName: jest.fn(),
}));

jest.mock('./Tools/mcp', () => ({ reinitMCPServer: jest.fn() }));
jest.mock('~/server/services/Schedules', () => ({
  recordMCPToolAuthFailure: jest.fn(async () => true),
}));
jest.mock('./GraphTokenService', () => ({ getGraphApiToken: jest.fn() }));
jest.mock('./OboTokenService', () => ({ exchangeOboToken: jest.fn() }));
jest.mock('./OboPolicyService', () => ({ createOboTrustChecker: jest.fn(() => jest.fn()) }));

const { logger } = require('@librechat/data-schemas');
const { Constants, Permissions, PermissionTypes } = require('librechat-data-provider');
const { createMCPTool, createMCPTools } = require('./MCP');

const D = Constants.mcp_delimiter;
const SERVER_NAME = 'coolify';
const CONVERSATION_ID = 'conversation-7f3c';

describe('MCP error lines (fork snotra)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    require('~/config').getFlowStateManager.mockReturnValue({
      createFlowWithHandler: jest.fn(),
      failFlow: jest.fn(),
    });
    require('~/models').getRoleByName.mockResolvedValue({
      permissions: { [PermissionTypes.MCP_SERVERS]: { [Permissions.USE]: true } },
    });
  });

  it('names the server and the conversation of a failed tool call', async () => {
    require('~/config').getMCPManager.mockReturnValue({
      callTool: jest.fn(async () => {
        throw new Error('upstream 503 from the MCP server');
      }),
    });
    const user = { id: 'user-1', role: 'USER' };
    const mcpTool = await createMCPTool({
      res: { write: jest.fn(), flush: jest.fn() },
      user,
      config: { url: 'https://coolify.example.com/mcp' },
      toolKey: `list_applications${D}${SERVER_NAME}`,
      provider: 'openai',
      userMCPAuthMap: {},
      availableTools: {
        [`list_applications${D}${SERVER_NAME}`]: {
          function: { description: 'List', parameters: { type: 'object', properties: {} } },
        },
      },
    });

    await expect(
      mcpTool.invoke(
        {},
        {
          configurable: { user },
          metadata: { provider: 'openai', thread_id: CONVERSATION_ID, run_id: 'run-1' },
          toolCall: {},
        },
      ),
    ).rejects.toThrow();

    const line = logger.error.mock.calls
      .map(([message]) => String(message))
      .find((message) => message.includes('Error calling MCP tool'));
    expect(line).toBeDefined();
    expect(line).toContain(`[${SERVER_NAME}]`);
    expect(line).toContain(`[Conversation: ${CONVERSATION_ID}]`);
  });

  it('names the server and the conversation of a server that fails to start for a turn', async () => {
    require('./Tools/mcp').reinitMCPServer.mockResolvedValue({ tools: null });

    const tools = await createMCPTools({
      res: { write: jest.fn(), flush: jest.fn() },
      user: { id: 'user-starting', role: 'USER' },
      serverName: SERVER_NAME,
      config: { url: 'https://coolify.example.com/mcp', source: 'yaml' },
      provider: 'openai',
      userMCPAuthMap: {},
      requestBody: { conversationId: CONVERSATION_ID },
    });

    expect(tools).toEqual([]);
    expect(logger.warn).toHaveBeenCalledWith('[MCP] Failed to reinitialize server', {
      serverName: SERVER_NAME,
      conversationId: CONVERSATION_ID,
    });
  });
});
