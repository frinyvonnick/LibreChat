const { Constants: AgentConstants } = require('@librechat/agents');
const {
  Constants,
  Permissions,
  EModelEndpoint,
  PermissionTypes,
  AgentCapabilities,
} = require('librechat-data-provider');

const mockGetEndpointsConfig = jest.fn();
const mockGetAppConfig = jest.fn();
const mockGetMCPServerTools = jest.fn();
const mockGetCachedTools = jest.fn();
const mockSendEvent = jest.fn();
const mockEmitChunk = jest.fn();
const mockCreateAttachedWorkspaceBashTool = jest.fn(() => ({ name: AgentConstants.BASH_TOOL }));
const mockLaneGitRecorder = jest.fn();
const mockCreateLaneGitRecorder = jest.fn(() => mockLaneGitRecorder);
const mockSetConvoLaneGit = jest.fn();
const mockGetConvoLaneContext = jest.fn();
const mockReserveConvoLaneGitSeq = jest.fn();
const attachedWorkspaceOperations = [
  'read_file',
  'search_text',
  'list_files',
  'write_file',
  'preview_edit',
  'edit_file',
  'execute_command',
];
const mockResolveCodeExecutionWorkspaceContext = jest.fn(async ({ context }) => {
  if (context.environmentType !== 'attached') {
    return context;
  }
  const environmentId = context.environmentId ?? 'personal-machine';
  return {
    ...context,
    environmentId,
    codeWorkspace: {
      environmentId,
      workspaceId: 'project-a',
      operations: attachedWorkspaceOperations,
    },
  };
});
const mockPrimeSearchFiles = jest.fn().mockResolvedValue({});
const mockPrimeCodeFiles = jest.fn().mockResolvedValue({});
jest.mock('~/server/services/Config', () => ({
  getEndpointsConfig: (...args) => mockGetEndpointsConfig(...args),
  getAppConfig: (...args) => mockGetAppConfig(...args),
  getMCPServerTools: (...args) => mockGetMCPServerTools(...args),
  getCachedTools: (...args) => mockGetCachedTools(...args),
}));

const mockLoadToolDefinitions = jest.fn();
const mockGetUserMCPAuthMap = jest.fn();
jest.mock('@librechat/api', () => ({
  ...jest.requireActual('@librechat/api'),
  AGENT_EXPECTED_MCP_TOOLS_UNAVAILABLE: 'AGENT_EXPECTED_MCP_TOOLS_UNAVAILABLE',
  isFatalAgentInitializationError: (error, { signal } = {}) =>
    (signal?.aborted === true && (error === signal.reason || error?.name === 'AbortError')) ||
    ['AGENT_EXPECTED_MCP_TOOLS_UNAVAILABLE', 'resource_recovery_required'].includes(error?.code),
  selectMCPUpstreamTokenProvider: ({
    upstreamTokenProvider,
    upstreamTokenProviderResolver,
    createSessionProvider,
  }) =>
    upstreamTokenProviderResolver
      ? upstreamTokenProvider
      : (upstreamTokenProvider ?? createSessionProvider()),
  loadToolDefinitions: (...args) => mockLoadToolDefinitions(...args),
  getUserMCPAuthMap: (...args) => mockGetUserMCPAuthMap(...args),
  createAuthIdentityContext: ({ user, tenantId }) => ({
    appUserId: user?._id?.toString?.() ?? user?.id,
    openidSubject: user?.openidId,
    tenantId: tenantId ?? user?.tenantId,
    openidIssuer: user?.openidIssuer,
  }),
  sendEvent: (...args) => mockSendEvent(...args),
  GenerationJobManager: {
    emitChunk: (...args) => mockEmitChunk(...args),
  },
  resolveCodeExecutionWorkspaceContext: (...args) =>
    mockResolveCodeExecutionWorkspaceContext(...args),
  createAttachedWorkspaceBashTool: (...args) => mockCreateAttachedWorkspaceBashTool(...args),
  createLaneGitRecorder: (...args) => mockCreateLaneGitRecorder(...args),
}));

const mockLoadToolsUtil = jest.fn();
jest.mock('~/app/clients/tools/util', () => ({
  loadTools: (...args) => mockLoadToolsUtil(...args),
}));

const mockLoadActionSets = jest.fn();
const mockDomainParser = jest.fn();
const mockLegacyDomainEncode = jest.fn();
const mockDecryptMetadata = jest.fn();
const mockCreateActionTool = jest.fn();
const mockGetServerConfig = jest.fn();
const mockFlowManager = { getFlowState: jest.fn() };
const mockResolveConfigServers = jest.fn();
const mockResolveMcpServerNames = jest.fn();
const mockUserCanUseMCPServers = jest.fn().mockResolvedValue(true);
jest.mock('~/server/services/Tools/credentials', () => ({
  loadAuthValues: jest.fn().mockResolvedValue({}),
}));
jest.mock('~/server/services/Tools/search', () => ({
  createOnSearchResults: jest.fn(),
}));
jest.mock('~/server/services/Tools/mcp', () => ({
  reinitMCPServer: jest.fn(),
}));
jest.mock('~/server/services/Files/process', () => ({
  processFileURL: jest.fn(),
  uploadImageBuffer: jest.fn(),
}));
jest.mock('~/app/clients/tools/util/fileSearch', () => ({
  primeFiles: (...args) => mockPrimeSearchFiles(...args),
}));
jest.mock('~/server/services/Files/Code/process', () => ({
  primeFiles: (...args) => mockPrimeCodeFiles(...args),
}));
jest.mock('../ActionService', () => ({
  loadActionSets: (...args) => mockLoadActionSets(...args),
  decryptMetadata: (...args) => mockDecryptMetadata(...args),
  createActionTool: (...args) => mockCreateActionTool(...args),
  domainParser: (...args) => mockDomainParser(...args),
  legacyDomainEncode: (...args) => mockLegacyDomainEncode(...args),
}));
jest.mock('~/server/services/Threads', () => ({
  recordUsage: jest.fn(),
}));
const mockGetRoleByName = jest.fn();
const mockFindToken = jest.fn();
jest.mock('~/models', () => ({
  findPluginAuthsByKeys: jest.fn(),
  findToken: (...args) => mockFindToken(...args),
  getRoleByName: (...args) => mockGetRoleByName(...args),
  setConvoLaneGit: (...args) => mockSetConvoLaneGit(...args),
  getConvoLaneContext: (...args) => mockGetConvoLaneContext(...args),
  reserveConvoLaneGitSeq: (...args) => mockReserveConvoLaneGitSeq(...args),
}));
jest.mock('~/config', () => ({
  getFlowStateManager: jest.fn(() => mockFlowManager),
  getMCPServersRegistry: jest.fn(() => ({
    getServerConfig: (...args) => mockGetServerConfig(...args),
  })),
}));
jest.mock('~/server/services/MCP', () => ({
  resolveConfigServers: (...args) => mockResolveConfigServers(...args),
  resolveMcpServerNames: (...args) => mockResolveMcpServerNames(...args),
  resolveMcpServerContext: async (...args) => {
    const configServers = (await mockResolveConfigServers(...args)) ?? {};
    const serverNames = Object.keys(configServers);
    return { configServers, serverNames, rawServerNames: serverNames };
  },
  /** Mirrors the real resolver's shape; these fixtures use safe names, so the
   *  raw set is always the complete audit. */
  resolveCollisionAuditNames: jest.fn(async ({ rawServerNames, accessibleServerNames }) => ({
    names: accessibleServerNames?.length ? accessibleServerNames : rawServerNames,
    complete: true,
  })),
  createMCPPermissionContext: jest.fn((req) => ({
    canUseServers: (user) => mockUserCanUseMCPServers(user, req),
  })),
  userCanUseMCPServers: mockUserCanUseMCPServers,
}));
jest.mock('~/cache', () => ({
  getLogStores: jest.fn(() => ({})),
}));
const { loadAgentTools } = require('../ToolService');
const { reinitMCPServer } = require('~/server/services/Tools/mcp');

/** Role document shape `checkAccess` reads; all three role-gated tools granted. */
function buildRole(overrides = {}) {
  return {
    name: 'USER',
    permissions: {
      [PermissionTypes.FILE_SEARCH]: { [Permissions.USE]: true },
      [PermissionTypes.RUN_CODE]: { [Permissions.USE]: true },
      [PermissionTypes.WEB_SEARCH]: { [Permissions.USE]: true },
      ...overrides,
    },
  };
}

function createMockReq(capabilities) {
  return {
    user: { id: 'user_123', role: 'USER' },
    config: {
      endpoints: {
        [EModelEndpoint.agents]: {
          capabilities,
        },
      },
    },
  };
}

function createEndpointsConfig(capabilities) {
  return {
    [EModelEndpoint.agents]: { capabilities },
  };
}

beforeAll(() => {
  process.env.GITHUB_TOKEN = process.env.GITHUB_TOKEN || 'ghp_test';
});

/** Snotra: the MCP sign-in of a user without any stored token (`deferSignInWithoutStoredTokens`). */
describe('ToolService (snotra) - OAuth sign-in without a stored token', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockLoadToolDefinitions.mockResolvedValue({
      toolDefinitions: [],
      toolRegistry: new Map(),
      hasDeferredTools: false,
    });
    mockLoadToolsUtil.mockResolvedValue({ loadedTools: [], toolContextMap: {} });
    mockLoadActionSets.mockResolvedValue([]);
    mockDecryptMetadata.mockImplementation(async (metadata) => metadata);
    mockGetMCPServerTools.mockResolvedValue(null);
    mockGetCachedTools.mockResolvedValue(null);
    mockGetUserMCPAuthMap.mockResolvedValue({});
    mockGetRoleByName.mockResolvedValue(buildRole());
    mockGetServerConfig.mockImplementation(async (name, _userId, candidates) => candidates?.[name]);
    mockFlowManager.getFlowState.mockResolvedValue(undefined);
    mockResolveConfigServers.mockResolvedValue({});
    mockResolveMcpServerNames.mockResolvedValue([]);
    mockPrimeSearchFiles.mockResolvedValue({});
    mockPrimeCodeFiles.mockResolvedValue({});
  });

  describe('an on_use server', () => {
    const serverName = 'Sheets';
    const mcpTool = `read${Constants.mcp_delimiter}${serverName}`;
    const ownCatalog = {
      [mcpTool]: {
        type: 'function',
        function: { name: mcpTool, description: 'Read a sheet', parameters: {} },
      },
    };
    const declaredCatalog = {
      [mcpTool]: {
        type: 'function',
        function: {
          name: mcpTool,
          description: 'Read a sheet',
          parameters: { type: 'object', properties: {} },
        },
      },
    };
    const capabilities = [AgentCapabilities.tools, AgentCapabilities.deferred_tools];
    const deferredAgent = {
      id: 'agent_123',
      tools: [mcpTool],
      tool_options: { [mcpTool]: { defer_loading: true } },
    };

    const signInRequired = { availableTools: null, failureReason: 'oauth_required' };

    const setUp = (serverConfig) => {
      mockGetEndpointsConfig.mockResolvedValue(createEndpointsConfig(capabilities));
      mockResolveConfigServers.mockResolvedValue({
        [serverName]: {
          type: 'streamable-http',
          url: 'https://mcp.example.com/sheets',
          requiresOAuth: true,
          oauthPrompt: 'on_use',
          oauthToolCatalog: [{ name: 'read', description: 'Read a sheet' }],
          ...serverConfig,
        },
      });
      mockGetMCPServerTools.mockResolvedValue(null);
      mockFlowManager.getFlowState.mockResolvedValue(null);
      mockLoadToolDefinitions.mockImplementation(async (params, deps) => {
        const fetched = await deps.getOrFetchMCPServerTools(params.userId, serverName);
        return {
          toolDefinitions: fetched ? [{ name: mcpTool }] : [],
          toolRegistry: new Map(),
          hasDeferredTools: fetched != null,
          mcpResolution: {
            resolvedToolCount: fetched ? 1 : 0,
            unloaded: fetched ? [] : [{ server: serverName }],
          },
        };
      });
      reinitMCPServer.mockImplementation(async ({ returnOnOAuth, oauthStart }) => {
        if (returnOnOAuth === false) {
          return { availableTools: ownCatalog };
        }
        await oauthStart('https://auth.example.com/sheets');
        return signInRequired;
      });
    };

    const oauthEvents = () =>
      mockSendEvent.mock.calls.filter(([, event]) =>
        event.data?.stepDetails?.tool_calls?.some((call) => call.name?.startsWith('oauth')),
      );

    const loadTurn = () =>
      loadAgentTools({
        req: createMockReq(capabilities),
        res: { writableEnded: false },
        agent: deferredAgent,
        definitionsOnly: true,
      });

    /** Recette du 27/12 : jamais connectée, la personne relançait à chaque tour un flux OAuth
     *  de 10 min et deux erreurs au journal, pour une connexion de toute façon reportée. */
    it.each([
      ['offers the declared catalog', {}, declaredCatalog],
      ['leaves the sign-in to its tool', { oauthToolCatalog: undefined }, undefined],
    ])(
      'does not connect at turn start for a user who never signed in: %s',
      async (_label, serverConfig, expectedTools) => {
        setUp(serverConfig);
        mockFindToken.mockResolvedValue(null);

        const result = await loadTurn();

        expect(reinitMCPServer).not.toHaveBeenCalled();
        expect(result.mcpAvailableTools?.[serverName]).toEqual(expectedTools);
        expect(oauthEvents()).toHaveLength(0);
        if (!expectedTools) {
          expect(result.mcpSignIns).toEqual([{ serverName, attended: expect.any(Object) }]);
        }
      },
    );

    it('does not connect at turn start after an earlier invitation expired', async () => {
      setUp();
      mockFindToken.mockResolvedValue(null);
      mockFlowManager.getFlowState.mockResolvedValue({
        status: 'FAILED',
        error: 'Flow timed out',
        createdAt: Date.now() - 11 * 60 * 1000,
      });

      const result = await loadTurn();

      expect(reinitMCPServer).not.toHaveBeenCalled();
      expect(result.mcpAvailableTools?.[serverName]).toEqual(declaredCatalog);
      expect(oauthEvents()).toHaveLength(0);
    });

    it('still asks at turn start, for a user who never signed in, when the server keeps the default prompt', async () => {
      setUp({ oauthPrompt: undefined });
      mockFindToken.mockResolvedValue(null);

      await loadTurn();

      expect(reinitMCPServer).toHaveBeenCalled();
      expect(oauthEvents()).toHaveLength(1);
    });

    it('connects as before for a user whose stored token no longer works', async () => {
      setUp();
      mockFindToken.mockResolvedValue({ expiresAt: new Date(0) });

      await loadTurn();

      expect(reinitMCPServer).toHaveBeenCalled();
    });
  });
});
