const express = require('express');
const request = require('supertest');

const mockCallTool = jest.fn();
const mockGetServerConfig = jest.fn();
const mockResolveConfigServers = jest.fn();

jest.mock('@librechat/api', () => ({
  createSafeUser: (user) => ({ id: user.id, role: user.role }),
  generateCheckAccess: () => (_req, _res, next) => next(),
}));

jest.mock('~/config', () => ({
  getMCPManager: () => ({ callTool: (...args) => mockCallTool(...args) }),
  getMCPServersRegistry: () => ({ getServerConfig: (...args) => mockGetServerConfig(...args) }),
  getFlowStateManager: () => ({}),
}));

jest.mock('~/server/middleware', () => ({
  requireJwtAuth: (req, _res, next) => {
    req.user = { id: 'user-1', role: 'USER' };
    next();
  },
}));

jest.mock('~/server/services/MCP', () => ({
  resolveConfigServers: (...args) => mockResolveConfigServers(...args),
}));

jest.mock('~/models', () => ({
  findToken: jest.fn(),
  createToken: jest.fn(),
  updateToken: jest.fn(),
  deleteTokens: jest.fn(),
  getRoleByName: jest.fn(),
}));

jest.mock('~/cache', () => ({ getLogStores: jest.fn() }));

const router = require('./canvasDropEmbed');
const { readEmbedLink } = router;

const BASE_HOST = 'yvonnickfrin.page';
const TOKEN = 'cdl1.eyJjIjoiYWJjIn0.c2lnbmF0dXJl';
const EMBED_URL = `https://ma-page.${BASE_HOST}/.well-known/canvas-drop/embed?t=${TOKEN}`;
const EXPIRES_AT = '2026-12-15T08:02:00.000Z';

function createApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/canvas-drop', router);
  return app;
}

function toolText(payload) {
  return [typeof payload === 'string' ? payload : JSON.stringify(payload), undefined];
}

beforeEach(() => {
  mockResolveConfigServers.mockResolvedValue({});
  mockGetServerConfig.mockResolvedValue({ url: `https://${BASE_HOST}/mcp`, requiresOAuth: true });
  mockCallTool.mockResolvedValue(toolText({ embedUrl: EMBED_URL, expiresAt: EXPIRES_AT }));
});

describe('POST /api/canvas-drop/embed-link', () => {
  it('returns the embed link of the page and the host it checked, and nothing else', async () => {
    const response = await request(createApp())
      .post('/api/canvas-drop/embed-link')
      .send({ canvasId: 'cnv_123' });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      embedUrl: EMBED_URL,
      expiresAt: EXPIRES_AT,
      pageBaseHost: BASE_HOST,
    });
    expect(response.headers['cache-control']).toBe('no-store');
  });

  it('serves the pages of another canvas-drop instance, on its own host', async () => {
    const otherEmbedUrl = `https://ma-page.cd.localhost/.well-known/canvas-drop/embed?t=${TOKEN}`;
    mockGetServerConfig.mockResolvedValue({ url: 'https://cd.localhost/mcp' });
    mockCallTool.mockResolvedValue(toolText({ embedUrl: otherEmbedUrl, expiresAt: EXPIRES_AT }));

    const response = await request(createApp())
      .post('/api/canvas-drop/embed-link')
      .send({ canvasId: 'cnv_123' });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      embedUrl: otherEmbedUrl,
      expiresAt: EXPIRES_AT,
      pageBaseHost: 'cd.localhost',
    });
  });

  it('calls only create_embed_link on the canvas-drop server, as the signed-in person', async () => {
    await request(createApp()).post('/api/canvas-drop/embed-link').send({ canvasId: 'cnv_123' });

    expect(mockGetServerConfig).toHaveBeenCalledWith('canvas-drop', 'user-1', {}, 'USER');
    expect(mockCallTool).toHaveBeenCalledTimes(1);
    const invocation = mockCallTool.mock.calls[0][0];
    expect(invocation.serverName).toBe('canvas-drop');
    expect(invocation.toolName).toBe('create_embed_link');
    expect(invocation.toolArguments).toEqual({ id: 'cnv_123' });
    expect(invocation.user).toEqual({ id: 'user-1', role: 'USER' });
    expect(invocation.serverConfig).toEqual({
      url: `https://${BASE_HOST}/mcp`,
      requiresOAuth: true,
    });
  });

  it('cannot be steered to another tool or another server by the body', async () => {
    const response = await request(createApp()).post('/api/canvas-drop/embed-link').send({
      canvasId: 'cnv_123',
      toolName: 'delete_canvas',
      serverName: 'other',
    });

    expect(response.status).toBe(400);
    expect(response.body).toEqual({ code: 'INVALID_REQUEST' });
    expect(mockCallTool).not.toHaveBeenCalled();
  });

  it.each([
    ['no body', undefined],
    ['a missing canvasId', {}],
    ['a number', { canvasId: 42 }],
    ['an empty id', { canvasId: '' }],
    ['a path', { canvasId: '../admin' }],
    ['an over-long id', { canvasId: 'a'.repeat(129) }],
  ])('refuses %s', async (_label, body) => {
    const response = await request(createApp()).post('/api/canvas-drop/embed-link').send(body);

    expect(response.status).toBe(400);
    expect(response.body).toEqual({ code: 'INVALID_REQUEST' });
    expect(mockCallTool).not.toHaveBeenCalled();
  });

  it.each([
    ['canvas not found', 404, 'CANVAS_NOT_FOUND'],
    ['NOT_PUBLISHED: this canvas has no live version', 409, 'CANVAS_NOT_PUBLISHED'],
    ['EMBED_DISABLED: embedding is not configured on this instance', 503, 'EMBED_DISABLED'],
    ['SOMETHING_ELSE: unexpected', 502, 'UPSTREAM_ERROR'],
  ])('names the refusal "%s"', async (text, status, code) => {
    mockCallTool.mockResolvedValue(toolText(text));

    const response = await request(createApp())
      .post('/api/canvas-drop/embed-link')
      .send({ canvasId: 'cnv_123' });

    expect(response.status).toBe(status);
    expect(response.body).toEqual({ code });
  });

  it('asks to reconnect canvas-drop at once, without waiting for a sign-in nobody will do', async () => {
    /** Like `MCPManager.callTool`: an attended caller waits on the OAuth flow until its signal
     *  aborts; an unattended one leaves at the first prompt with `OAuthPromptUnattendedError`. */
    mockCallTool.mockImplementation(async ({ unattended, oauthStart, options }) => {
      if (unattended) {
        const error = new Error('MCP sign-in is required and cannot be completed');
        error.name = 'OAuthPromptUnattendedError';
        error.code = 'mcp_reauth_required';
        throw error;
      }
      await oauthStart?.('https://yvonnickfrin.page/oauth/authorize?state=x');
      await new Promise((_resolve, reject) =>
        options.signal.addEventListener('abort', () => reject(options.signal.reason)),
      );
    });

    const answered = request(createApp())
      .post('/api/canvas-drop/embed-link')
      .send({ canvasId: 'cnv_123' })
      .then((response) => response);
    const tooSlow = new Promise((resolve) => setTimeout(() => resolve('too slow'), 1000));
    const response = await Promise.race([answered, tooSlow]);

    expect(response).not.toBe('too slow');
    expect(response.status).toBe(424);
    expect(response.body).toEqual({ code: 'MCP_REAUTH_REQUIRED' });
    expect(mockCallTool.mock.calls[0][0].unattended).toBe(true);
  });

  it('asks to reconnect canvas-drop when the credential is rejected', async () => {
    const rejected = new Error('rejected');
    rejected.name = 'MCPAuthenticationRejectedError';
    mockCallTool.mockRejectedValue(rejected);

    const response = await request(createApp())
      .post('/api/canvas-drop/embed-link')
      .send({ canvasId: 'cnv_123' });

    expect(response.status).toBe(424);
    expect(response.body).toEqual({ code: 'MCP_REAUTH_REQUIRED' });
  });

  it('hides any other failure behind UPSTREAM_ERROR, without its message', async () => {
    mockCallTool.mockRejectedValue(new Error('socket hang up at 10.0.0.3 with secret abc'));

    const response = await request(createApp())
      .post('/api/canvas-drop/embed-link')
      .send({ canvasId: 'cnv_123' });

    expect(response.status).toBe(502);
    expect(response.body).toEqual({ code: 'UPSTREAM_ERROR' });
  });

  it('reports EMBED_DISABLED when no canvas-drop server is configured', async () => {
    mockGetServerConfig.mockResolvedValue(undefined);

    const response = await request(createApp())
      .post('/api/canvas-drop/embed-link')
      .send({ canvasId: 'cnv_123' });

    expect(response.status).toBe(503);
    expect(response.body).toEqual({ code: 'EMBED_DISABLED' });
    expect(mockCallTool).not.toHaveBeenCalled();
  });

  it('refuses a link that is not a canvas-drop entry address of the configured host', async () => {
    mockCallTool.mockResolvedValue(
      toolText({
        embedUrl: 'https://evil.example/.well-known/canvas-drop/embed?t=x',
        expiresAt: EXPIRES_AT,
      }),
    );

    const response = await request(createApp())
      .post('/api/canvas-drop/embed-link')
      .send({ canvasId: 'cnv_123' });

    expect(response.status).toBe(502);
    expect(response.body).toEqual({ code: 'UPSTREAM_ERROR' });
  });
});

describe('POST /api/canvas-drop/resolve-page', () => {
  const PAGE_URL = `https://ma-page.${BASE_HOST}/`;
  const resolve = (body) => request(createApp()).post('/api/canvas-drop/resolve-page').send(body);

  beforeEach(() => {
    mockCallTool.mockResolvedValue(
      toolText({
        id: 'cnv_123',
        slug: 'ma-page',
        url: PAGE_URL,
        publicationState: 'published',
        publicationToken: 'secret-publication-token',
      }),
    );
  });

  it('returns the id and address of the page, and nothing else', async () => {
    const response = await resolve({ pageUrl: `${PAGE_URL}notes?x=1#top` });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ canvasId: 'cnv_123', url: PAGE_URL });
    expect(response.headers['cache-control']).toBe('no-store');
  });

  it('asks canvas-drop for the page host only, with get_canvas, as the signed-in person', async () => {
    await resolve({ pageUrl: `${PAGE_URL}notes?x=1#top` });

    expect(mockCallTool).toHaveBeenCalledTimes(1);
    const invocation = mockCallTool.mock.calls[0][0];
    expect(invocation.serverName).toBe('canvas-drop');
    expect(invocation.toolName).toBe('get_canvas');
    expect(invocation.toolArguments).toEqual({ ref: PAGE_URL, view: 'brief' });
    expect(invocation.user).toEqual({ id: 'user-1', role: 'USER' });
    expect(invocation.unattended).toBe(true);
  });

  it.each([
    ['no body', undefined],
    ['another key', { pageUrl: PAGE_URL, toolName: 'delete_canvas' }],
    ['a number', { pageUrl: 42 }],
    ['not an address', { pageUrl: 'ma-page' }],
    ['plain http', { pageUrl: PAGE_URL.replace('https:', 'http:') }],
    ['the base host itself', { pageUrl: `https://${BASE_HOST}/` }],
    ['two labels', { pageUrl: `https://a.ma-page.${BASE_HOST}/` }],
    ['a look-alike host', { pageUrl: `https://ma-page.${BASE_HOST}.evil.example/` }],
    ['a suffix-only host', { pageUrl: `https://evil${BASE_HOST}/` }],
    ['credentials', { pageUrl: `https://u:p@ma-page.${BASE_HOST}/` }],
    ['a port', { pageUrl: `https://ma-page.${BASE_HOST}:8443/` }],
    ['an over-long address', { pageUrl: `${PAGE_URL}${'a'.repeat(2048)}` }],
  ])('refuses %s without calling canvas-drop', async (_label, body) => {
    const response = await resolve(body);

    expect(response.status).toBe(400);
    expect(response.body).toEqual({ code: 'INVALID_REQUEST' });
    expect(mockCallTool).not.toHaveBeenCalled();
  });

  it('names an unknown or hidden page CANVAS_NOT_FOUND', async () => {
    mockCallTool.mockResolvedValue(toolText('canvas not found'));

    const response = await resolve({ pageUrl: PAGE_URL });

    expect(response.status).toBe(404);
    expect(response.body).toEqual({ code: 'CANVAS_NOT_FOUND' });
  });

  it.each([
    ['an answer that is not JSON', 'SOMETHING_ELSE: unexpected'],
    ['an id outside the pattern', JSON.stringify({ id: '../admin', url: PAGE_URL })],
    ['another page', JSON.stringify({ id: 'cnv_9', url: `https://autre.${BASE_HOST}/` })],
  ])('refuses %s with UPSTREAM_ERROR', async (_label, text) => {
    mockCallTool.mockResolvedValue(toolText(text));

    const response = await resolve({ pageUrl: PAGE_URL });

    expect(response.status).toBe(502);
    expect(response.body).toEqual({ code: 'UPSTREAM_ERROR' });
  });

  it('asks to reconnect canvas-drop when the sign-in is needed', async () => {
    const error = new Error('MCP sign-in is required and cannot be completed');
    error.name = 'OAuthPromptUnattendedError';
    mockCallTool.mockRejectedValue(error);

    const response = await resolve({ pageUrl: PAGE_URL });

    expect(response.status).toBe(424);
    expect(response.body).toEqual({ code: 'MCP_REAUTH_REQUIRED' });
  });

  it('reports EMBED_DISABLED when no canvas-drop server is configured', async () => {
    mockGetServerConfig.mockResolvedValue(undefined);

    const response = await resolve({ pageUrl: PAGE_URL });

    expect(response.status).toBe(503);
    expect(response.body).toEqual({ code: 'EMBED_DISABLED' });
    expect(mockCallTool).not.toHaveBeenCalled();
  });

  it('hides any other failure behind UPSTREAM_ERROR, without its message', async () => {
    mockCallTool.mockRejectedValue(new Error('socket hang up with secret abc'));

    const response = await resolve({ pageUrl: PAGE_URL });

    expect(response.status).toBe(502);
    expect(response.body).toEqual({ code: 'UPSTREAM_ERROR' });
  });
});

describe('readEmbedLink', () => {
  const read = (embedUrl, expiresAt = EXPIRES_AT) =>
    readEmbedLink(JSON.stringify({ embedUrl, expiresAt }), BASE_HOST);

  it('accepts the contract shape', () => {
    expect(read(EMBED_URL)).toEqual({ embedUrl: EMBED_URL, expiresAt: EXPIRES_AT });
  });

  it.each([
    ['plain http', EMBED_URL.replace('https:', 'http:')],
    ['the base host itself', `https://${BASE_HOST}/.well-known/canvas-drop/embed?t=${TOKEN}`],
    ['two labels', `https://a.b.${BASE_HOST}/.well-known/canvas-drop/embed?t=${TOKEN}`],
    [
      'a look-alike host',
      `https://ma-page.${BASE_HOST}.evil.example/.well-known/canvas-drop/embed?t=${TOKEN}`,
    ],
    ['credentials', `https://u:p@ma-page.${BASE_HOST}/.well-known/canvas-drop/embed?t=${TOKEN}`],
    ['a port', `https://ma-page.${BASE_HOST}:8443/.well-known/canvas-drop/embed?t=${TOKEN}`],
    ['another path', `https://ma-page.${BASE_HOST}/.well-known/canvas-drop/embedx?t=${TOKEN}`],
    ['an extra parameter', `${EMBED_URL}&next=https://evil.example`],
    ['a repeated token', `${EMBED_URL}&t=${TOKEN}`],
    ['a fragment', `${EMBED_URL}#x`],
    ['a session token', EMBED_URL.replace('cdl1.', 'cds1.')],
  ])('refuses %s', (_label, embedUrl) => {
    expect(read(embedUrl)).toBeNull();
  });

  it('refuses a missing or invalid expiry', () => {
    expect(readEmbedLink(JSON.stringify({ embedUrl: EMBED_URL }), BASE_HOST)).toBeNull();
    expect(read(EMBED_URL, 'tomorrow')).toBeNull();
  });

  it('refuses text that is not the JSON object', () => {
    expect(readEmbedLink('canvas not found', BASE_HOST)).toBeNull();
    expect(readEmbedLink('[]', BASE_HOST)).toBeNull();
  });
});
