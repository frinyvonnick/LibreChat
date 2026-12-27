/**
 * Fork (snotra): what an App receives when its MCP server refuses a read. Recipe of 27/12 in
 * production: a panel that read a canvas-drop page after it was unpublished got a 500
 * (`NOT_PUBLISHED`, MCP error -32602) and an error log.
 */
import { EventEmitter } from 'events';
import { ErrorCode, McpError } from '@modelcontextprotocol/sdk/types.js';
import type { RequestHandler, Response } from 'express';
import type { MCPAppsControllerDependencies } from './controller';
import type { MCPAppsProxyManager } from '../apps';
import { createMCPAppsController } from './controller';
import { MCPAppOperationBudget } from './budget';
import { getPluginAuthMap } from '~/agents/auth';

jest.mock('~/agents/auth', () => ({ getPluginAuthMap: jest.fn() }));

/** The code the MCP specification gives a missing resource on `resources/read`. */
const RESOURCE_NOT_FOUND = -32002;

const makeRequest = () =>
  Object.assign(new EventEmitter(), {
    aborted: false,
    complete: true,
    destroyed: false,
    body: { serverName: 'srv', serverBinding: 'binding', uri: 'canvas-embed://page' },
    query: {},
    user: { id: 'user-1', role: 'USER' },
    config: {
      mcpSettings: { apps: true },
      mcpConfig: { srv: { type: 'stdio', command: 'test', args: [] } },
    },
  }) as unknown as Parameters<RequestHandler>[0];

const makeResponse = () => {
  const response = Object.assign(new EventEmitter(), {
    headersSent: false,
    writableEnded: false,
    destroyed: false,
    status: jest.fn(),
    json: jest.fn(),
    send: jest.fn(),
    setHeader: jest.fn(),
    removeHeader: jest.fn(),
    end: jest.fn(),
  });
  response.status.mockReturnValue(response);
  response.json.mockReturnValue(response);
  return response;
};

function makeController(manager: MCPAppsProxyManager) {
  const dependencies = {
    logger: { error: jest.fn() },
    sandboxPath: '/tmp/mcp-sandbox.html',
    sandboxFrameAncestors: 'https://host.example.com',
    readSandboxFile: jest.fn(() => '<script>/*__CSP_APPLIED__*/ /*__VIEW_CSP__*/</script>'),
    getManager: jest.fn(() => manager),
    getOperationBudget: jest.fn(() => new MCPAppOperationBudget()),
    getFlowManager: jest.fn(() => ({})),
    getAppConfig: jest.fn(),
    getSandboxCspLimits: jest.fn(async () => ({
      maxSourcesPerDirective: 32,
      maxSerializedLength: 4096,
    })),
    ensureConfigServers: jest.fn(async () => ({
      srv: { type: 'stdio', command: 'test', args: [] },
    })),
    getServerConfig: jest.fn(async () => ({ type: 'stdio', command: 'effective', args: [] })),
    recoverServerConfig: jest.fn(async (_serverName: string, config: unknown) => config),
    isAppServerConfig: jest.fn(async () => false),
    resolveCachedAppServerConfig: jest.fn(),
    findPluginAuthsByKeys: jest.fn(),
    tokenMethods: {
      findToken: jest.fn(),
      createToken: jest.fn(),
      updateToken: jest.fn(),
      deleteTokens: jest.fn(),
    },
    createOAuthCredentialsChanging: jest.fn(() => jest.fn(async () => async () => undefined)),
    createUpstreamTokenProvider: jest.fn(() => jest.fn()),
  } as unknown as MCPAppsControllerDependencies;
  return { controller: createMCPAppsController(dependencies), dependencies };
}

const makeManager = (): jest.Mocked<MCPAppsProxyManager> => ({
  validateAppBinding: jest.fn(),
  readResource: jest.fn(),
  listResources: jest.fn(),
  listResourceTemplates: jest.fn(),
  appToolCall: jest.fn(),
});

async function readRefusedWith(error: unknown) {
  const manager = makeManager();
  manager.readResource.mockRejectedValue(error);
  const { controller, dependencies } = makeController(manager);
  const response = makeResponse();
  await controller.readMCPResource(makeRequest(), response as unknown as Response, jest.fn());
  return { response, dependencies };
}

describe('an MCP server that refuses a resource read (snotra)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (getPluginAuthMap as jest.Mock).mockResolvedValue({});
  });

  it('answers a page that is no longer published with a client error that says why', async () => {
    const { response, dependencies } = await readRefusedWith(
      new McpError(ErrorCode.InvalidParams, 'NOT_PUBLISHED: this canvas has no live version'),
    );

    expect(response.status).toHaveBeenCalledWith(400);
    expect(response.json).toHaveBeenCalledWith({
      error: 'MCP error -32602: NOT_PUBLISHED: this canvas has no live version',
    });
    expect(dependencies.logger.error).not.toHaveBeenCalled();
  });

  it('answers a resource the server does not have with a 404', async () => {
    const { response, dependencies } = await readRefusedWith(
      new McpError(RESOURCE_NOT_FOUND, 'Resource not found'),
    );

    expect(response.status).toHaveBeenCalledWith(404);
    expect(response.json).toHaveBeenCalledWith({
      error: 'MCP error -32002: Resource not found',
    });
    expect(dependencies.logger.error).not.toHaveBeenCalled();
  });

  it('still hides a server fault behind the fallback message, and logs it', async () => {
    const { response, dependencies } = await readRefusedWith(
      new McpError(ErrorCode.InternalError, 'database password leaked here'),
    );

    expect(response.status).toHaveBeenCalledWith(500);
    expect(response.json).toHaveBeenCalledWith({ error: 'Failed to read resource' });
    expect(dependencies.logger.error).toHaveBeenCalled();
  });
});
