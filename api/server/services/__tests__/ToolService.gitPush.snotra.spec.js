/**
 * Fork (snotra) sre-git-push: the sandbox call of `bash_tool` as `loadToolsForExecution` builds it,
 * read on the body a local executor receives. The mocks are those of `ToolService.spec.js`; the
 * SDK bash tool, `resolveGitExecutionParams` and the credential reading are real, over an
 * in-memory store in place of the encrypted one.
 */
const { createServer } = require('node:http');
const { Constants: AgentConstants } = require('@librechat/agents');
const {
  Tools,
  Constants,
  Permissions,
  PermissionTypes,
  EModelEndpoint,
  AgentCapabilities,
} = require('librechat-data-provider');
const {
  GITHUB_CREDENTIALS_PLUGIN_KEY,
  GITHUB_REPOSITORIES_AUTH_FIELD,
  GITHUB_TOKEN_AUTH_FIELD,
} = require('@librechat/api');

const mockSavedCredentials = new Map();
jest.mock('~/server/services/PluginService', () => ({
  ...jest.requireActual('~/server/services/PluginService'),
  getUserPluginAuthValue: async (userId, authField, _throwError, pluginKey) => {
    const value = mockSavedCredentials.get(`${userId}|${pluginKey}|${authField}`);
    if (value == null) {
      throw Object.assign(new Error('not found'), { code: 'PLUGIN_AUTH_NOT_FOUND' });
    }
    return value;
  },
}));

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
const fingerprint = (...parts) =>
  createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 32);
const attachedEnvironment = (overrides = {}) => ({
  id: 'personal-machine',
  name: 'Personal machine',
  type: 'attached',
  owner: 'deployment',
  baseURL: 'http://attached-code.test/v1',
  workerId: 'worker-abc',
  ...overrides,
});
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
const mockCreateContextProgrammaticBashTool = jest.fn();
const mockGetUserMCPAuthMap = jest.fn();
const mockCreateRepositoryInstructionSource = jest.fn();
/** Fork (snotra) tool-search-discovered: the wrapper from the source, not from a built package. */
const mockCreateDiscoveredAwareToolSearch = jest.fn((params) =>
  require('../../../../packages/api/src/snotra/toolSearchDiscovered.ts').createDiscoveredAwareToolSearch(
    params,
  ),
);
jest.mock('@librechat/api', () => ({
  ...jest.requireActual('@librechat/api'),
  createDiscoveredAwareToolSearch: (...args) => mockCreateDiscoveredAwareToolSearch(...args),
  createRepositoryInstructionSource: (...args) => {
    mockCreateRepositoryInstructionSource(...args);
    return jest.requireActual('@librechat/api').createRepositoryInstructionSource(...args);
  },
  AGENT_EXPECTED_MCP_TOOLS_UNAVAILABLE: 'AGENT_EXPECTED_MCP_TOOLS_UNAVAILABLE',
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
  createContextProgrammaticBashTool: (...args) => {
    mockCreateContextProgrammaticBashTool(...args);
    return jest.requireActual('@librechat/api').createContextProgrammaticBashTool(...args);
  },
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
const mockGetRoleByName = jest.fn();
jest.mock('~/models', () => ({
  findPluginAuthsByKeys: jest.fn(),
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
const { loadToolsForExecution } = require('../ToolService');

const sreAgentId = 'agent_sre';
const otherAgentId = 'agent_other';
/** Placeholders in the executor's token shape; never a real token. */
const savedToken = `placeholder_${'s'.repeat(20)}`;
const gitPush = {
  repository: 'frinyvonnick/Snotra',
  branch: 'sre/fix-relay',
  commit: 'a'.repeat(40),
  directory: '/mnt/data/snotra',
};

describe('sre-git-push: bash_tool of loadToolsForExecution (fork snotra)', () => {
  const recordedBodies = [];
  let server;
  let baseUrl = '';

  beforeAll(async () => {
    server = createServer((request, response) => {
      const chunks = [];
      request.on('data', (chunk) => chunks.push(chunk));
      request.on('end', () => {
        recordedBodies.push(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        response.writeHead(200, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify({ session_id: 's1', stdout: 'ok', stderr: '', files: [] }));
      });
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
    process.env.LIBRECHAT_CODE_BASEURL = baseUrl;
  });

  afterAll(async () => {
    delete process.env.LIBRECHAT_CODE_BASEURL;
    await new Promise((resolve) => server.close(() => resolve()));
  });

  beforeEach(() => {
    jest.clearAllMocks();
    recordedBodies.length = 0;
    mockSavedCredentials.clear();
    mockSavedCredentials.set(
      `user_123|${GITHUB_CREDENTIALS_PLUGIN_KEY}|${GITHUB_TOKEN_AUTH_FIELD}`,
      savedToken,
    );
    mockSavedCredentials.set(
      `user_123|${GITHUB_CREDENTIALS_PLUGIN_KEY}|${GITHUB_REPOSITORIES_AUTH_FIELD}`,
      'frinyvonnick/Snotra',
    );
    mockLoadToolDefinitions.mockResolvedValue({
      toolDefinitions: [],
      toolRegistry: new Map(),
      hasDeferredTools: false,
    });
    mockLoadToolsUtil.mockResolvedValue({ loadedTools: [], toolContextMap: {} });
    mockLoadActionSets.mockResolvedValue([]);
    mockGetMCPServerTools.mockResolvedValue(null);
    mockGetCachedTools.mockResolvedValue(null);
    mockGetUserMCPAuthMap.mockResolvedValue({});
    mockGetRoleByName.mockResolvedValue({
      name: 'USER',
      permissions: { [PermissionTypes.RUN_CODE]: { [Permissions.USE]: true } },
    });
    mockResolveConfigServers.mockResolvedValue({});
    mockResolveMcpServerNames.mockResolvedValue([]);
    mockPrimeCodeFiles.mockResolvedValue({});
  });

  /** The main agent of the conversation is the listed one; `agentId` is the agent whose tools load. */
  async function loadBash(
    agentId,
    capabilities = [AgentCapabilities.tools, AgentCapabilities.execute_code],
  ) {
    const req = {
      user: { id: 'user_123', role: 'USER' },
      body: { agent_id: sreAgentId, conversationId: 'conversation-1' },
      config: {
        config: { snotra: { gitPush: { agentIds: [sreAgentId] } } },
        endpoints: { [EModelEndpoint.agents]: { capabilities } },
      },
    };
    mockGetEndpointsConfig.mockResolvedValue({ [EModelEndpoint.agents]: { capabilities } });
    return loadToolsForExecution({
      req,
      res: {},
      agent: { id: agentId, tools: [Tools.execute_code] },
      toolNames: [AgentConstants.BASH_TOOL, Constants.PROGRAMMATIC_TOOL_CALLING],
      toolRegistry: new Map([[AgentConstants.BASH_TOOL, { name: AgentConstants.BASH_TOOL }]]),
      actionsEnabled: false,
    });
  }

  async function bashBody(agentId) {
    const { loadedTools } = await loadBash(agentId);
    const bash = loadedTools.find((tool) => tool.name === AgentConstants.BASH_TOOL);
    await bash.invoke({ command: 'git log -1', git_push: gitPush }, { toolCall: {} });
    return recordedBodies[recordedBodies.length - 1];
  }

  it('sends the git_push of the listed agent, with the saved token and repositories', async () => {
    const body = await bashBody(sreAgentId);
    expect(body.git_push).toEqual(gitPush);
    expect(body.github_token).toBe(savedToken);
    expect(body.github_repositories).toEqual(['frinyvonnick/Snotra']);
    expect(body).not.toHaveProperty('gitPush');
  });

  it('drops the git_push of an agent outside the list, even when the main agent is listed', async () => {
    const body = await bashBody(otherAgentId);
    expect('git_push' in body).toBe(false);
    expect(body.github_token).toBe(savedToken);
  });

  it('gives run_tools_with_bash neither the token nor the push permission', async () => {
    await loadBash(sreAgentId, [
      AgentCapabilities.tools,
      AgentCapabilities.execute_code,
      AgentCapabilities.programmatic_tools,
    ]);
    expect(mockCreateContextProgrammaticBashTool).toHaveBeenCalledTimes(1);
    const [, context, identity] = mockCreateContextProgrammaticBashTool.mock.calls[0];
    expect(JSON.stringify({ context, identity })).not.toContain(savedToken);
    expect(Object.getOwnPropertySymbols(context ?? {})).toEqual([]);
    for (const field of ['github_token', 'github_repositories', 'git_push']) {
      expect(context).not.toHaveProperty(field);
    }
  });
});
