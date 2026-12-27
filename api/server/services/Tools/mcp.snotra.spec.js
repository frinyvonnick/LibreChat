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

const { loadMCPServerCatalogs } = require('./mcp');

/** Snotra (recette du 27/12) : la liste des outils de l'interface tentait, à chaque chargement de
 *  page, la connexion d'un serveur `on_use` pour un compte sans jeton, et journalisait « OAuth
 *  handling failed ». */
describe('loadMCPServerCatalogs (snotra) - an on_use server for a user without a stored token', () => {
  const user = { id: 'user-123' };
  const serverName = 'canvas-drop';
  const serverConfig = {
    type: 'streamable-http',
    url: 'https://canvas.example.com/mcp',
    requiresOAuth: true,
    oauthPrompt: 'on_use',
    oauthToolCatalog: [{ name: 'list_canvases', description: 'List canvases' }],
  };

  /** Runs the catalog with the real dependencies the service wires, and returns one discovery. */
  const discover = async () => {
    let discovery;
    mockLoadCatalogs.mockImplementation(async (_params, deps) => {
      discovery = await deps.discoverServerTools({
        user,
        serverName,
        configServers: { [serverName]: serverConfig },
      });
      return { serverTools: new Map(), serversWithoutTools: [serverName] };
    });
    await loadMCPServerCatalogs({ user, servers: [{ serverName, serverConfig }] });
    return discovery;
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockDiscoverServerTools.mockResolvedValue({ tools: [], oauthRequired: false, oauthUrl: null });
  });

  it('answers sign-in required without connecting', async () => {
    mockFindToken.mockResolvedValue(null);

    await expect(discover()).resolves.toEqual({
      tools: null,
      oauthRequired: true,
      oauthUrl: null,
      authenticationKind: 'oauth',
    });
    expect(mockDiscoverServerTools).not.toHaveBeenCalled();
  });

  it('discovers as before for a user who holds a stored token', async () => {
    mockFindToken.mockResolvedValue({ expiresAt: new Date(0) });

    await expect(discover()).resolves.toEqual({ tools: [], oauthRequired: false, oauthUrl: null });
    expect(mockDiscoverServerTools).toHaveBeenCalledTimes(1);
  });
});
