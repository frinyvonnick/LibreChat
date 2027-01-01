import type { Request, Response } from 'express';
import type { RemoveUserCredential, SaveUserCredential } from './gitHubCredentials';
import type { ReadUserCredential } from './gitPush';
import {
  GITHUB_CREDENTIALS_PLUGIN_KEY,
  GITHUB_REPOSITORIES_AUTH_FIELD,
  GITHUB_TOKEN_AUTH_FIELD,
} from './gitPush';
import { createGitHubCredentialsHandlers } from './gitHubCredentials';

/**
 * The handlers behind `/api/snotra/github-credentials`, over an in-memory credential store. The
 * encryption belongs to the store the route passes (`PluginService`), and `requireJwtAuth` to the
 * route: neither is exercised here.
 */

/** A placeholder in the executor's token shape; never a real token. */
const token = `placeholder_${'t'.repeat(20)}`;

function memoryStore() {
  const values = new Map<string, string>();
  const key = (userId: string, authField: string, pluginKey: string) =>
    `${userId}|${pluginKey}|${authField}`;
  const read: ReadUserCredential = async (userId, authField, _throwError, pluginKey) => {
    const value = values.get(key(userId, authField, pluginKey));
    if (value == null) {
      throw Object.assign(new Error('not found'), { code: 'PLUGIN_AUTH_NOT_FOUND' });
    }
    return value;
  };
  const save: SaveUserCredential = async (userId, authField, pluginKey, value) => {
    values.set(key(userId, authField, pluginKey), value);
  };
  const remove: RemoveUserCredential = async (userId, authField, _all, pluginKey) => {
    values.delete(key(userId, authField, pluginKey));
  };
  const tokenKey = key('user-1', GITHUB_TOKEN_AUTH_FIELD, GITHUB_CREDENTIALS_PLUGIN_KEY);
  const repositoriesKey = key(
    'user-1',
    GITHUB_REPOSITORIES_AUTH_FIELD,
    GITHUB_CREDENTIALS_PLUGIN_KEY,
  );
  return { values, tokenKey, repositoriesKey, read, save, remove };
}

function handlersOver(
  store: ReturnType<typeof memoryStore>,
  overrides: Partial<Parameters<typeof createGitHubCredentialsHandlers>[0]> = {},
) {
  return createGitHubCredentialsHandlers({
    readUserCredential: store.read,
    saveUserCredential: store.save,
    removeUserCredential: store.remove,
    ...overrides,
  });
}

function call(userId: string | undefined, body?: unknown) {
  const request = { user: userId == null ? undefined : { id: userId }, body } as unknown as Request;
  const sent: { status?: number; body?: unknown } = {};
  const response = {
    status(code: number) {
      sent.status = code;
      return this;
    },
    json(payload: unknown) {
      sent.body = payload;
      return this;
    },
  } as unknown as Response;
  return { request, response, sent };
}

async function readStatus(handlers: ReturnType<typeof handlersOver>, userId: string | undefined) {
  const read = call(userId);
  await handlers.read(read.request, read.response);
  return read.sent;
}

describe('sre-git-push: the handlers of the account GitHub token (fork snotra)', () => {
  it('hands the token and repositories to the store under the person, and never sends the token back', async () => {
    const store = memoryStore();
    const handlers = handlersOver(store);
    const saved = call('user-1', {
      token,
      repositories: 'frinyvonnick/Snotra, frinyvonnick/Snotra',
    });
    await handlers.save(saved.request, saved.response);
    expect(saved.sent).toEqual({
      status: 200,
      body: { state: 'saved', repositories: ['frinyvonnick/Snotra'] },
    });
    expect(store.values.get(store.tokenKey)).toBe(token);
    expect(store.values.get(store.repositoriesKey)).toBe('frinyvonnick/Snotra');

    const read = await readStatus(handlers, 'user-1');
    expect(read).toEqual({
      status: 200,
      body: { state: 'saved', repositories: ['frinyvonnick/Snotra'] },
    });
    expect(JSON.stringify(read)).not.toContain(token);
    expect((await readStatus(handlers, 'user-2')).body).toEqual({
      state: 'none',
      repositories: [],
    });
  });

  it('tells nothing saved, a half-saved pair and an unreadable store apart', async () => {
    const store = memoryStore();
    expect((await readStatus(handlersOver(store), 'user-1')).body).toEqual({
      state: 'none',
      repositories: [],
    });

    store.values.set(store.tokenKey, token);
    expect((await readStatus(handlersOver(store), 'user-1')).body).toEqual({
      state: 'incomplete',
      repositories: [],
    });

    store.values.delete(store.tokenKey);
    store.values.set(store.repositoriesKey, 'owner/name');
    expect((await readStatus(handlersOver(store), 'user-1')).body).toEqual({
      state: 'incomplete',
      repositories: ['owner/name'],
    });

    store.values.set(store.tokenKey, 'short');
    expect((await readStatus(handlersOver(store), 'user-1')).body).toEqual({
      state: 'incomplete',
      repositories: ['owner/name'],
    });

    const unreadable = handlersOver(store, {
      readUserCredential: async () => {
        throw new Error('decryption failed');
      },
    });
    expect((await readStatus(unreadable, 'user-1')).body).toEqual({
      state: 'unreadable',
      repositories: [],
    });
  });

  it('refuses a token or repositories out of the executor shapes, and saves nothing', async () => {
    const store = memoryStore();
    const handlers = handlersOver(store);
    for (const [body, error] of [
      [{ token: 'short', repositories: 'owner/name' }, 'invalid_token'],
      [{ token: `${token} x`, repositories: 'owner/name' }, 'invalid_token'],
      [{ token, repositories: '' }, 'invalid_repositories'],
      [{ token, repositories: 'owner/../name' }, 'invalid_repositories'],
      [{ token, repositories: 'owner/name.git' }, 'invalid_repositories'],
      [{ token, repositories: ['owner/name'] }, 'invalid_repositories'],
    ] as const) {
      const attempt = call('user-1', body);
      await handlers.save(attempt.request, attempt.response);
      expect(attempt.sent).toEqual({ status: 400, body: { error } });
    }
    expect(store.values.size).toBe(0);
  });

  it('writes no token when the repositories are not saved, and answers an error', async () => {
    const store = memoryStore();
    const handlers = handlersOver(store, {
      saveUserCredential: async (userId, authField, pluginKey, value, request) =>
        authField === GITHUB_REPOSITORIES_AUTH_FIELD
          ? new Error('database down')
          : store.save(userId, authField, pluginKey, value, request),
    });
    const saved = call('user-1', { token, repositories: 'owner/name' });
    await handlers.save(saved.request, saved.response);
    expect(saved.sent).toEqual({ status: 500, body: { error: 'not_saved' } });
    expect(store.values.has(store.tokenKey)).toBe(false);
  });

  it('answers an error, never a success, when the token or a removal is not saved', async () => {
    const store = memoryStore();
    const handlers = handlersOver(store, {
      saveUserCredential: async (userId, authField, pluginKey, value, request) =>
        authField === GITHUB_TOKEN_AUTH_FIELD
          ? new Error('encryption failed')
          : store.save(userId, authField, pluginKey, value, request),
      removeUserCredential: async () => new Error('database down'),
    });
    const saved = call('user-1', { token, repositories: 'owner/name' });
    await handlers.save(saved.request, saved.response);
    expect(saved.sent).toEqual({ status: 500, body: { error: 'not_saved' } });
    expect(store.values.has(store.tokenKey)).toBe(false);
    const removed = call('user-1');
    await handlers.remove(removed.request, removed.response);
    expect(removed.sent).toEqual({ status: 500, body: { error: 'not_removed' } });
  });

  it('removes both values of the person', async () => {
    const store = memoryStore();
    const handlers = handlersOver(store);
    const saved = call('user-1', { token, repositories: 'owner/name' });
    await handlers.save(saved.request, saved.response);
    const removed = call('user-1');
    await handlers.remove(removed.request, removed.response);
    expect(removed.sent).toEqual({ status: 200, body: { state: 'none', repositories: [] } });
    expect(store.values.size).toBe(0);
  });

  it('the handlers answer 401 when the request carries no person', async () => {
    const handlers = handlersOver(memoryStore());
    expect(await readStatus(handlers, undefined)).toEqual({
      status: 401,
      body: { error: 'unauthenticated' },
    });
  });
});
