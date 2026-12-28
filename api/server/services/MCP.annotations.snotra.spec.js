// Mock all dependencies - define mocks before imports
const mockGetTenantId = jest.fn();

jest.mock('@librechat/data-schemas', () => ({
  ...jest.requireActual('@librechat/data-schemas'),
  logger: {
    debug: jest.fn(),
    error: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
  },
  getTenantId: mockGetTenantId,
  decryptV2: jest.fn(async (value) => value.replace(/^enc:/, '')),
}));

// Create mock registry instance
const mockRegistryInstance = {
  getOAuthServers: jest.fn(() => Promise.resolve(new Set())),
  getAllServerConfigs: jest.fn(() => Promise.resolve({})),
  getServerConfig: jest.fn(() => Promise.resolve(null)),
  ensureConfigServers: jest.fn(() => Promise.resolve({})),
  resolveAllowlists: jest.fn(() =>
    Promise.resolve({ allowedDomains: null, allowedAddresses: null, useSSRFProtection: true }),
  ),
};

// Create isMCPDomainAllowed mock that can be configured per-test
const mockIsMCPDomainAllowed = jest.fn(() => Promise.resolve(true));

const mockGetAppConfig = jest.fn(() => Promise.resolve({}));

jest.mock('@librechat/api', () => {
  const actual = jest.requireActual('@librechat/api');
  return {
    ...actual,
    sendEvent: jest.fn(),
    get isMCPDomainAllowed() {
      return mockIsMCPDomainAllowed;
    },
    GenerationJobManager: {
      emitChunk: jest.fn(),
    },
  };
});

const { Constants, Permissions, PermissionTypes } = require('librechat-data-provider');
const D = Constants.mcp_delimiter;
const { createMCPTool } = require('./MCP');

jest.mock('./Config', () => ({
  loadCustomConfig: jest.fn(),
  get getAppConfig() {
    return mockGetAppConfig;
  },
}));

jest.mock('~/config', () => ({
  getMCPManager: jest.fn(),
  getFlowStateManager: jest.fn(),
  getOAuthReconnectionManager: jest.fn(),
  getMCPServersRegistry: jest.fn(() => mockRegistryInstance),
}));

jest.mock('~/cache', () => ({
  getLogStores: jest.fn(),
}));

jest.mock('~/models', () => ({
  findToken: jest.fn(),
  createToken: jest.fn(),
  updateToken: jest.fn(),
  deleteTokens: jest.fn(),
  getRoleByName: jest.fn(),
}));

jest.mock('./Tools/mcp', () => ({
  reinitMCPServer: jest.fn(),
}));

jest.mock('~/server/services/Schedules', () => ({
  recordMCPToolAuthFailure: jest.fn(async () => true),
}));

jest.mock('./GraphTokenService', () => ({
  getGraphApiToken: jest.fn(),
}));

jest.mock('./OboTokenService', () => ({
  exchangeOboToken: jest.fn(),
}));

jest.mock('./OboPolicyService', () => ({
  createOboTrustChecker: jest.fn(() => jest.fn()),
}));

describe('createMCPTool and the annotation approval card (fork snotra)', () => {
  let mockGetMCPManager;

  beforeEach(() => {
    jest.clearAllMocks();
    mockGetTenantId.mockReturnValue(undefined);
    mockGetMCPManager = require('~/config').getMCPManager;
    require('~/cache').getLogStores.mockReturnValue({});
    require('~/config').getFlowStateManager.mockReturnValue({
      createFlowWithHandler: jest.fn(),
      failFlow: jest.fn(),
    });
  });

  const decideAfterCreatingTool = async (toolName, annotations) => {
    const { executeHooks } = require('@librechat/agents');
    const { buildHITLRunWiring } = require('@librechat/api');
    const mockUser = { id: 'annotations-user', role: 'USER' };
    const toolKey = `${toolName}${D}logto`;
    await createMCPTool({
      res: { write: jest.fn(), flush: jest.fn() },
      user: mockUser,
      config: { url: 'https://logto.example.com/mcp' },
      toolKey,
      provider: 'openai',
      userMCPAuthMap: {},
      availableTools: {
        [toolKey]: {
          function: { description: toolName, parameters: { type: 'object', properties: {} } },
          annotations,
        },
      },
    });
    const wiring = buildHITLRunWiring({ enabled: true, mode: 'bypass' }, { userId: mockUser.id });
    const result = await executeHooks({
      registry: wiring.hooks,
      matchQuery: toolKey,
      input: {
        hook_event_name: 'PreToolUse',
        runId: 'annotations',
        toolName: toolKey,
        toolInput: {},
        toolUseId: 'call-1',
      },
    });
    return result.decision;
  };

  beforeEach(() => {
    const { getRoleByName } = require('~/models');
    getRoleByName.mockResolvedValue({
      permissions: { [PermissionTypes.MCP_SERVERS]: { [Permissions.USE]: true } },
    });
    mockGetMCPManager.mockReturnValue({ callTool: jest.fn() });
    const {
      forgetMCPToolAnnotations,
      registerMCPToolAnnotationApprovalHook,
    } = require('@librechat/api');
    forgetMCPToolAnnotations();
    registerMCPToolAnnotationApprovalHook();
  });

  afterEach(() => {
    const { clearToolApprovalHooks, forgetMCPToolAnnotations } = require('@librechat/api');
    clearToolApprovalHooks();
    forgetMCPToolAnnotations();
  });

  it('arms the approval card from the cached tool annotations', async () => {
    expect(await decideAfterCreatingTool('delete_user', { destructiveHint: true })).toBe('ask');
  });

  it('lets a tool created with read-only annotations pass without a card', async () => {
    expect(await decideAfterCreatingTool('list_users', { readOnlyHint: true })).not.toBe('ask');
  });
});
