/**
 * Fork (snotra) sre-espace-persistant: the outside behaviour of the reservation when an agent is
 * saved. The real routes' handlers, over HTTP and an in-memory database, refuse `agent-user` to a
 * new agent and to an agent outside `snotra.statefulCode.agentUserAgentIds`, and accept it for a
 * listed one. The mocks are those of `v1.spec.js`.
 */
const mongoose = require('mongoose');
const express = require('express');
const request = require('supertest');
const { createModels } = require('@librechat/data-schemas');
const { Tools, PermissionBits } = require('librechat-data-provider');
const { MongoMemoryServer } = require('mongodb-memory-server');

// Only mock the dependencies that are not database-related
jest.mock('~/server/services/Config', () => ({
  getCachedTools: jest.fn().mockResolvedValue({
    web_search: true,
    execute_code: true,
    file_search: true,
  }),
}));

jest.mock('~/server/services/Files/strategies', () => ({
  getStrategyFunctions: jest.fn(),
}));

jest.mock('~/server/services/Files/images/avatar', () => ({
  resizeAvatar: jest.fn(),
}));

jest.mock('sharp', () =>
  jest.fn(() => ({
    metadata: jest.fn().mockResolvedValue({}),
    toFormat: jest.fn().mockReturnThis(),
    toBuffer: jest.fn().mockResolvedValue(Buffer.alloc(0)),
  })),
);

jest.mock('@librechat/api', () => ({
  ...jest.requireActual('@librechat/api'),
  mergeDeploymentSkillIds: jest.fn((ids) => ids),
  refreshAgentS3AvatarUrl: jest.fn(),
}));

jest.mock('~/server/services/Files/process', () => ({
  filterFile: jest.fn(),
}));

jest.mock('~/server/services/PermissionService', () => ({
  findAccessibleResources: jest.fn().mockResolvedValue([]),
  findPubliclyAccessibleResources: jest.fn().mockResolvedValue([]),
  getResourcePermissionsMap: jest.fn().mockResolvedValue(new Map()),
  grantPermission: jest.fn(),
  hasPublicPermission: jest.fn().mockResolvedValue(false),
}));

jest.mock('~/models', () => {
  const mongoose = require('mongoose');
  const { createMethods } = require('@librechat/data-schemas');
  const methods = createMethods(mongoose, {
    removeAllPermissions: jest.fn().mockResolvedValue(undefined),
  });
  return {
    ...methods,
    getCategoriesWithCounts: jest.fn(),
    deleteFileByFilter: jest.fn(),
  };
});

// Mock cache for S3 avatar refresh tests
const mockCache = {
  get: jest.fn(),
  set: jest.fn(),
  delete: jest.fn(),
};
jest.mock('~/cache', () => ({
  getLogStores: jest.fn(() => mockCache),
}));

const {
  createAgent: createAgentHandler,
  updateAgent: routeUpdateAgent,
  duplicateAgent: duplicateAgentHandler,
  revertAgentVersion: revertAgentVersionHandler,
} = require('./v1');
const { createAgentAccessMiddleware, toUpdatableAgent } = require('@librechat/api');
const db = require('~/models');

const LISTED_AGENT_ID = 'agent_sre';
const OTHER_AGENT_ID = 'agent_other';

/** A deployment that allows `agent-user` and reserves it to the SRE agent. */
const deploymentConfig = {
  endpoints: {
    agents: { statefulCodeSessions: { allowedEnvironments: ['agent-user', 'conversation'] } },
  },
  config: { snotra: { statefulCode: { agentUserAgentIds: [LISTED_AGENT_ID] } } },
};

const authorizeUpdate = createAgentAccessMiddleware(
  { requiredPermission: PermissionBits.EDIT, includeVersionCount: true },
  {
    getAgentWithVersionCount: (agentId) =>
      db.getAgentWithVersionCount({ id: agentId }).then(toUpdatableAgent),
    hasCapability: async () => true,
    checkPermission: async () => true,
  },
);

describe('saving an agent in agent-user through the agent routes', () => {
  let mongoServer;
  let Agent;
  let app;
  const user = { id: new mongoose.Types.ObjectId().toString(), role: 'USER' };

  beforeAll(async () => {
    mongoServer = await MongoMemoryServer.create();
    await mongoose.connect(mongoServer.getUri());
    createModels(mongoose);
    Agent = mongoose.models.Agent;
    app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.user = user;
      req.config = deploymentConfig;
      next();
    });
    app.post('/api/agents', createAgentHandler);
    app.patch('/api/agents/:id', (req, res) =>
      authorizeUpdate(req, res, () => routeUpdateAgent(req, res)),
    );
    app.post('/api/agents/:id/duplicate', duplicateAgentHandler);
    app.post('/api/agents/:id/revert', revertAgentVersionHandler);
  }, 20000);

  afterAll(async () => {
    await mongoose.disconnect();
    await mongoServer?.stop();
  });

  beforeEach(async () => {
    await Agent.deleteMany({});
  });

  const savedAgent = (id) =>
    Agent.create({
      id,
      name: 'Saved',
      provider: 'openai',
      model: 'gpt-4',
      author: user.id,
      tools: [Tools.execute_code],
      stateful_code_sessions: true,
      stateful_code_environment: 'conversation',
    });
  const toAgentUser = { stateful_code_sessions: true, stateful_code_environment: 'agent-user' };

  it('refuses a new agent in agent-user and saves nothing', async () => {
    const response = await request(app)
      .post('/api/agents')
      .send({
        name: 'New',
        provider: 'openai',
        model: 'gpt-4',
        tools: [Tools.execute_code],
        ...toAgentUser,
      });
    expect(response.status).toBe(403);
    expect(await Agent.countDocuments()).toBe(0);
  });

  it('refuses to move an agent outside the list to agent-user', async () => {
    await savedAgent(OTHER_AGENT_ID);
    const response = await request(app).patch(`/api/agents/${OTHER_AGENT_ID}`).send(toAgentUser);
    expect(response.status).toBe(403);
    const persisted = await Agent.findOne({ id: OTHER_AGENT_ID }).lean();
    expect(persisted.stateful_code_environment).toBe('conversation');
  });

  it('moves the listed agent to agent-user', async () => {
    await savedAgent(LISTED_AGENT_ID);
    const response = await request(app).patch(`/api/agents/${LISTED_AGENT_ID}`).send(toAgentUser);
    expect(response.status).toBe(200);
    const persisted = await Agent.findOne({ id: LISTED_AGENT_ID }).lean();
    expect(persisted.stateful_code_environment).toBe('agent-user');
  });

  it('still creates a new agent in conversation', async () => {
    const response = await request(app)
      .post('/api/agents')
      .send({
        name: 'New',
        provider: 'openai',
        model: 'gpt-4',
        tools: [Tools.execute_code],
        stateful_code_sessions: true,
        stateful_code_environment: 'conversation',
      });
    expect(response.status).toBe(201);
  });

  /** An agent in conversation whose first saved version ran in agent-user. */
  const agentWithAgentUserVersion = (id) =>
    Agent.create({
      id,
      name: 'Saved',
      provider: 'openai',
      model: 'gpt-4',
      author: user.id,
      tools: [Tools.execute_code],
      stateful_code_sessions: true,
      stateful_code_environment: 'conversation',
      versions: [
        {
          name: 'Saved',
          provider: 'openai',
          model: 'gpt-4',
          tools: [Tools.execute_code],
          ...toAgentUser,
        },
      ],
    });

  it('restores a version in agent-user for the listed agent only', async () => {
    await agentWithAgentUserVersion(LISTED_AGENT_ID);
    const restored = await request(app)
      .post(`/api/agents/${LISTED_AGENT_ID}/revert`)
      .send({ version_index: 0 });
    expect(restored.status).toBe(200);
    expect((await Agent.findOne({ id: LISTED_AGENT_ID }).lean()).stateful_code_environment).toBe(
      'agent-user',
    );

    await agentWithAgentUserVersion(OTHER_AGENT_ID);
    const refused = await request(app)
      .post(`/api/agents/${OTHER_AGENT_ID}/revert`)
      .send({ version_index: 0 });
    expect(refused.status).toBe(403);
    expect((await Agent.findOne({ id: OTHER_AGENT_ID }).lean()).stateful_code_environment).toBe(
      'conversation',
    );
  });

  it('refuses to duplicate the listed agent while it runs in agent-user: the copy has a new id', async () => {
    await savedAgent(LISTED_AGENT_ID);
    await Agent.updateOne({ id: LISTED_AGENT_ID }, { stateful_code_environment: 'agent-user' });
    const response = await request(app).post(`/api/agents/${LISTED_AGENT_ID}/duplicate`).send({});
    expect(response.status).toBe(403);
    expect(await Agent.countDocuments()).toBe(1);
  });
});
