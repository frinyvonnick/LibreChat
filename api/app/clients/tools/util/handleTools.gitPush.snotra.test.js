/**
 * Fork (snotra) sre-git-push: the sandbox call of the legacy `execute_code` tool as `loadTools`
 * builds it, read on the body a local executor receives. The SDK code tool,
 * `resolveGitExecutionParams` and the credential reading are real, over an in-memory store in
 * place of the encrypted one.
 */
const { createServer } = require('node:http');
const { Tools, Permissions, PermissionTypes } = require('librechat-data-provider');
const {
  GITHUB_CREDENTIALS_PLUGIN_KEY,
  GITHUB_REPOSITORIES_AUTH_FIELD,
  GITHUB_TOKEN_AUTH_FIELD,
} = require('@librechat/api');

const mockSavedCredentials = new Map();
const mockGetRoleByName = jest.fn();

jest.mock('@librechat/data-schemas', () => ({
  ...jest.requireActual('@librechat/data-schemas'),
  logger: { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

jest.mock('~/models', () => ({
  ...jest.requireActual('~/models'),
  getRoleByName: (...args) => mockGetRoleByName(...args),
}));

jest.mock('~/server/services/Config', () => ({
  ...jest.requireActual('~/server/services/Config'),
  checkCapability: jest.fn(async () => false),
  getMCPServerTools: jest.fn(async () => ({})),
}));

jest.mock('~/server/services/Files/Code/process', () => ({
  primeFiles: jest.fn(async () => ({ files: [], toolContext: undefined })),
}));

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

const { loadTools } = require('./handleTools');

const sreAgentId = 'agent_sre';
const otherAgentId = 'agent_other';
/** A placeholder in the executor's token shape; never a real token. */
const savedToken = `placeholder_${'s'.repeat(20)}`;
const gitPush = {
  repository: 'frinyvonnick/Snotra',
  branch: 'sre/fix-relay',
  commit: 'a'.repeat(40),
  directory: '/mnt/data/snotra',
};

describe('sre-git-push: execute_code of loadTools (fork snotra)', () => {
  const recordedBodies = [];
  let server;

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
    process.env.LIBRECHAT_CODE_BASEURL = `http://127.0.0.1:${server.address().port}`;
  });

  afterAll(async () => {
    delete process.env.LIBRECHAT_CODE_BASEURL;
    await new Promise((resolve) => server.close(() => resolve()));
  });

  beforeEach(() => {
    recordedBodies.length = 0;
    mockSavedCredentials.clear();
    mockSavedCredentials.set(
      `user-1|${GITHUB_CREDENTIALS_PLUGIN_KEY}|${GITHUB_TOKEN_AUTH_FIELD}`,
      savedToken,
    );
    mockSavedCredentials.set(
      `user-1|${GITHUB_CREDENTIALS_PLUGIN_KEY}|${GITHUB_REPOSITORIES_AUTH_FIELD}`,
      'frinyvonnick/Snotra',
    );
    mockGetRoleByName.mockResolvedValue({
      name: 'USER',
      permissions: { [PermissionTypes.RUN_CODE]: { [Permissions.USE]: true } },
    });
  });

  /** The main agent of the conversation is the listed one; `agentId` is the agent whose tools load. */
  async function codeBody(agentId) {
    const { loadedTools } = await loadTools({
      user: 'user-1',
      agent: { id: agentId, tools: [Tools.execute_code] },
      tools: [Tools.execute_code],
      options: {
        req: {
          user: { id: 'user-1', role: 'USER' },
          body: { agent_id: sreAgentId, conversationId: 'conversation-1' },
          config: { config: { snotra: { gitPush: { agentIds: [sreAgentId] } } } },
          app: { locals: {} },
        },
      },
    });
    const tool = loadedTools.find((loaded) => loaded.name === Tools.execute_code);
    await tool.invoke({ lang: 'bash', code: 'git log -1', git_push: gitPush }, { toolCall: {} });
    return recordedBodies[recordedBodies.length - 1];
  }

  it('sends the git_push of the listed agent, with the saved token and repositories', async () => {
    const body = await codeBody(sreAgentId);
    expect(body.git_push).toEqual(gitPush);
    expect(body.github_token).toBe(savedToken);
    expect(body.github_repositories).toEqual(['frinyvonnick/Snotra']);
    expect(body).not.toHaveProperty('gitPush');
  });

  it('drops the git_push of an agent outside the list, even when the main agent is listed', async () => {
    const body = await codeBody(otherAgentId);
    expect('git_push' in body).toBe(false);
    expect(body.github_token).toBe(savedToken);
  });
});
