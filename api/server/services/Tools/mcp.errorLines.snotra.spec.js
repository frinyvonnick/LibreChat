/**
 * Fork (snotra) mcp-error-lines: the line that says an MCP server failed to start names the server
 * (`serverName`) and the conversation (`conversationId`) when the operator declared the server, so
 * the SRE agent and OTel can tell which server held a turn up. A server a person created keeps the
 * upstream line, without its name.
 */
const mockGetConnection = jest.fn();
const mockDiscoverServerTools = jest.fn();
const mockGetGraphApiToken = jest.fn();
const mockUpdateMCPServerTools = jest.fn();
const mockGetMCPToolsCacheGeneration = jest.fn().mockResolvedValue('generation-current');
const mockGetToolPublicationGeneration = jest.fn().mockReturnValue('generation-current');
const mockLoadCatalogs = jest.fn();
const mockGetUserMCPAuthMap = jest.fn();
const mockFormatMCPServerTools = jest.fn();
const mockGetMCPServerTools = jest.fn();
const mockCacheMCPServerTools = jest.fn();
const mockGetServerToolFunctionsSnapshot = jest.fn();
const mockClearCatalogRecoveryState = jest.fn();
const mockInvalidateCachedTools = jest.fn();

jest.mock('@librechat/api', () => ({
  ...jest.requireActual('@librechat/api'),
  loadMCPServerCatalogs: (...args) => mockLoadCatalogs(...args),
  getUserMCPAuthMap: (...args) => mockGetUserMCPAuthMap(...args),
  formatMCPServerTools: (...args) => mockFormatMCPServerTools(...args),
}));

jest.mock('~/config', () => ({
  getMCPManager: jest.fn(() => ({
    getConnection: mockGetConnection,
    discoverServerTools: mockDiscoverServerTools,
    getServerToolFunctionsSnapshot: mockGetServerToolFunctionsSnapshot,
    getToolPublicationGeneration: mockGetToolPublicationGeneration,
    clearCatalogRecoveryState: mockClearCatalogRecoveryState,
  })),
  getMCPServersRegistry: jest.fn(() => ({ getServerConfig: jest.fn() })),
  getFlowStateManager: jest.fn(() => ({})),
}));
const mockFindToken = jest.fn();
jest.mock('~/models', () => ({
  findToken: (...args) => mockFindToken(...args),
  createToken: jest.fn(),
  updateToken: jest.fn(),
  deleteTokens: jest.fn(),
  findPluginAuthsByKeys: jest.fn(),
}));
jest.mock('~/server/services/Config', () => ({
  updateMCPServerTools: mockUpdateMCPServerTools,
  getMCPToolsCacheGeneration: mockGetMCPToolsCacheGeneration,
  getMCPServerTools: mockGetMCPServerTools,
  cacheMCPServerTools: mockCacheMCPServerTools,
  invalidateCachedTools: mockInvalidateCachedTools,
}));
jest.mock('~/server/services/MCPAuthorizationFenceRetry', () => ({
  persistMCPAuthorizationFenceRetry: jest.fn().mockResolvedValue('retry-v1'),
  clearMCPAuthorizationFenceRetry: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('~/server/services/GraphTokenService', () => ({
  getGraphApiToken: mockGetGraphApiToken,
}));
jest.mock('~/cache', () => ({
  getLogStores: jest.fn(() => ({})),
}));
jest.mock('~/cache/getLogStores', () => jest.fn(() => ({})));
jest.mock('~/server/services/Schedules', () => ({
  recordMCPToolAuthFailure: jest.fn(async () => true),
}));

const { logger } = require('@librechat/data-schemas');
const { reinitMCPServer } = require('./mcp');

const SERVER_NAME = 'coolify';
const CONVERSATION_ID = 'conversation-7f3c';
const INITIALIZATION_LINE = '[MCP Reinitialize] Error initializing MCP server';

describe('reinitMCPServer (snotra) - the error line of a server that does not start', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(logger, 'error').mockImplementation(() => {});
    mockGetConnection.mockRejectedValue(new Error('connect ECONNREFUSED'));
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('names the server and the conversation of a server declared by the operator', async () => {
    await reinitMCPServer({
      user: { id: 'user-1' },
      serverName: SERVER_NAME,
      serverConfig: {
        type: 'streamable-http',
        url: 'https://coolify.example.com/mcp',
        source: 'yaml',
      },
      requestBody: { conversationId: CONVERSATION_ID },
    });

    expect(logger.error).toHaveBeenCalledWith(INITIALIZATION_LINE, {
      serverName: SERVER_NAME,
      conversationId: CONVERSATION_ID,
    });
  });

  it('keeps the upstream line, without the name, for a server a person created', async () => {
    await reinitMCPServer({
      user: { id: 'user-1' },
      serverName: 'my-private-server',
      serverConfig: {
        type: 'streamable-http',
        url: 'https://private.example.com/mcp',
        source: 'user',
      },
      requestBody: { conversationId: CONVERSATION_ID },
    });

    expect(logger.error).toHaveBeenCalledWith(INITIALIZATION_LINE);
  });
});
