/**
 * Fork (snotra) sre-git-push: `/api/snotra/github-credentials` with the real router, the real
 * `PluginService` and its real encryption, over an in-memory `~/models` store. `requireJwtAuth`
 * is a stand-in that lets a request through only with an `Authorization` header: the test proves
 * the router puts it in front of every verb, not how it checks a session.
 */
const express = require('express');
const request = require('supertest');

const mockPluginAuths = new Map();
const mockKeyOf = ({ userId, authField, pluginKey }) => `${userId}|${pluginKey}|${authField}`;

jest.mock('~/models', () => ({
  findOnePluginAuth: async (search) => mockPluginAuths.get(mockKeyOf(search)) ?? null,
  updatePluginAuth: async (document) => {
    mockPluginAuths.set(mockKeyOf(document), document);
    return document;
  },
  deletePluginAuth: async (search) => {
    mockPluginAuths.delete(mockKeyOf(search));
    return { deletedCount: 1 };
  },
}));

jest.mock('~/server/middleware', () => ({
  requireJwtAuth: (req, res, next) => {
    if (req.headers.authorization !== 'Bearer session-of-user-1') {
      return res.status(401).json({ message: 'Unauthorized' });
    }
    req.user = { id: 'user-1' };
    next();
  },
  configMiddleware: (req, _res, next) => {
    req.config = { credentials: {} };
    next();
  },
}));

/** A placeholder in the executor's token shape; never a real token. */
const token = `placeholder_${'t'.repeat(20)}`;
const session = { Authorization: 'Bearer session-of-user-1' };

describe('sre-git-push: the GitHub credentials route (fork snotra)', () => {
  let app;

  beforeAll(() => {
    app = express();
    app.use(express.json());
    app.use('/api/snotra/github-credentials', require('../snotraGitHubCredentials'));
  });

  beforeEach(() => mockPluginAuths.clear());

  it('refuses every verb without a session, and touches no stored value', async () => {
    for (const method of ['get', 'put', 'delete']) {
      const response = await request(app)
        [method]('/api/snotra/github-credentials')
        .send({ token, repositories: 'owner/name' });
      expect(response.status).toBe(401);
    }
    expect(mockPluginAuths.size).toBe(0);
  });

  it('stores the token encrypted, reads it back as saved, and never returns it', async () => {
    const saved = await request(app)
      .put('/api/snotra/github-credentials')
      .set(session)
      .send({ token, repositories: 'frinyvonnick/Snotra' });
    expect(saved.status).toBe(200);
    expect(saved.body).toEqual({ state: 'saved', repositories: ['frinyvonnick/Snotra'] });

    const stored = [...mockPluginAuths.values()];
    expect(stored.map(({ pluginKey }) => pluginKey)).toEqual(['snotra_github', 'snotra_github']);
    for (const { value } of stored) {
      expect(value).toMatch(/^v3:[0-9a-f]{32}:[0-9a-f]+$/);
    }
    expect(JSON.stringify(stored)).not.toContain(token);

    const read = await request(app).get('/api/snotra/github-credentials').set(session);
    expect(read.body).toEqual({ state: 'saved', repositories: ['frinyvonnick/Snotra'] });
    expect(read.text).not.toContain(token);

    const removed = await request(app).delete('/api/snotra/github-credentials').set(session);
    expect(removed.body).toEqual({ state: 'none', repositories: [] });
    expect(mockPluginAuths.size).toBe(0);
  });
});
