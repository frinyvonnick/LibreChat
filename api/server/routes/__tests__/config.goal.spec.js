/** Fork (snotra): the client lists `/goal` in its `/` menu only when the deployment turns goals on. */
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

const goalConfig = {
  config: {
    snotra: { goal: { evaluator: { endpoint: 'Qwen', model: 'Qwen' }, maxRelaunches: 50 } },
  },
};

function createApp({ signedIn = true } = {}) {
  const app = express();
  app.disable('x-powered-by');
  if (signedIn) {
    app.use((req, _res, next) => {
      req.user = user;
      next();
    });
  }
  app.use('/api/config', configRoute);
  return app;
}

afterEach(() => {
  jest.resetAllMocks();
});

describe('GET /api/config goal command', () => {
  it('tells a signed-in person that /goal is on when the yaml sets snotra.goal', async () => {
    mockGetAppConfig.mockResolvedValue(goalConfig);

    const response = await request(createApp()).get('/api/config');

    expect(response.status).toBe(200);
    expect(response.body.goalEnabled).toBe(true);
  });

  it('says nothing of /goal without the yaml block, with enabled: false, nor before sign-in', async () => {
    mockGetAppConfig.mockResolvedValue({ config: { snotra: {} }, endpoints: { agents: {} } });
    const withoutGoal = await request(createApp()).get('/api/config');
    expect(withoutGoal.body).not.toHaveProperty('goalEnabled');

    mockGetAppConfig.mockResolvedValue({
      config: { snotra: { goal: { ...goalConfig.config.snotra.goal, enabled: false } } },
    });
    const turnedOff = await request(createApp()).get('/api/config');
    expect(turnedOff.body).not.toHaveProperty('goalEnabled');

    mockGetAppConfig.mockResolvedValue(goalConfig);
    const signedOut = await request(createApp({ signedIn: false })).get('/api/config');
    expect(signedOut.body).not.toHaveProperty('goalEnabled');
  });
});
