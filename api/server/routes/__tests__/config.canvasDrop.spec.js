/** Fork (snotra): the client checks canvas-drop page addresses against the configured host. */
jest.mock('~/cache/getLogStores');

const mockGetAppConfig = jest.fn();
jest.mock('~/server/services/Config/app', () => ({
  getAppConfig: (...args) => mockGetAppConfig(...args),
}));

jest.mock('~/server/services/Config/ldap', () => ({
  getLdapConfig: jest.fn(() => null),
}));

jest.mock('~/server/middleware/roles/capabilities', () => ({
  hasCapability: jest.fn(),
}));

jest.mock('@librechat/data-schemas', () => ({
  ...jest.requireActual('@librechat/data-schemas'),
  getTenantId: jest.fn(() => undefined),
}));

jest.mock('@librechat/api', () => ({
  ...jest.requireActual('@librechat/api'),
  getCloudFrontConfig: jest.fn(() => null),
}));

const request = require('supertest');
const express = require('express');
const configRoute = require('../config');

const user = { id: 'user123', role: 'USER', tenantId: undefined };

function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use((req, _res, next) => {
    req.user = user;
    next();
  });
  app.use('/api/config', configRoute);
  return app;
}

afterEach(() => {
  jest.resetAllMocks();
});

describe('GET /api/config canvas-drop page host', () => {
  it('serves the host of the canvas-drop MCP server', async () => {
    mockGetAppConfig.mockResolvedValue({
      mcpConfig: { 'canvas-drop': { type: 'streamable-http', url: 'https://cd.localhost/mcp' } },
    });

    const response = await request(createApp()).get('/api/config');

    expect(response.status).toBe(200);
    expect(response.body.canvasDropPageBaseHost).toBe('cd.localhost');
  });

  it('serves no host to a person who is not signed in', async () => {
    mockGetAppConfig.mockResolvedValue({
      mcpConfig: { 'canvas-drop': { type: 'streamable-http', url: 'https://cd.localhost/mcp' } },
    });
    const app = express();
    app.use('/api/config', configRoute);

    const response = await request(app).get('/api/config');

    expect(response.status).toBe(200);
    expect(response.body).not.toHaveProperty('canvasDropPageBaseHost');
  });

  it.each([
    ['no canvas-drop server', { mcpConfig: { other: { url: 'https://other.example/mcp' } } }],
    ['no MCP config', {}],
    ['an unreadable address', { mcpConfig: { 'canvas-drop': { url: 'not a url' } } }],
  ])('serves no host for %s', async (_label, appConfig) => {
    mockGetAppConfig.mockResolvedValue(appConfig);

    const response = await request(createApp()).get('/api/config');

    expect(response.status).toBe(200);
    expect(response.body).not.toHaveProperty('canvasDropPageBaseHost');
  });
});
