import type { Request, Response } from 'express';
import type { RemoveUserCredential, SaveUserCredential } from './gitHubCredentials';
import type { ReadUserCredential } from './gitPush';
import {
  GITHUB_CREDENTIALS_PLUGIN_KEY,
  GITHUB_REPOSITORIES_AUTH_FIELD,
  GITHUB_TOKEN_AUTH_FIELD,
} from './gitPush';
import { createGitHubCredentialsHandlers } from './gitHubCredentials';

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
  return { values, key, read, save, remove };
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

describe('sre-git-push: the GitHub token of the account (fork snotra)', () => {
  it('saves the token and repositories encrypted under the person, and never sends the token back', async () => {
    const store = memoryStore();
    const handlers = createGitHubCredentialsHandlers({
      readUserCredential: store.read,
      saveUserCredential: store.save,
      removeUserCredential: store.remove,
    });
    const saved = call('user-1', {
      token,
      repositories: 'frinyvonnick/Snotra, frinyvonnick/Snotra',
    });
    await handlers.save(saved.request, saved.response);
    expect(saved.sent).toEqual({
      status: 200,
      body: { saved: true, repositories: ['frinyvonnick/Snotra'] },
    });
    expect(
      store.values.get(store.key('user-1', GITHUB_TOKEN_AUTH_FIELD, GITHUB_CREDENTIALS_PLUGIN_KEY)),
    ).toBe(token);
    expect(
      store.values.get(
        store.key('user-1', GITHUB_REPOSITORIES_AUTH_FIELD, GITHUB_CREDENTIALS_PLUGIN_KEY),
      ),
    ).toBe('frinyvonnick/Snotra');

    const read = call('user-1');
    await handlers.read(read.request, read.response);
    expect(read.sent).toEqual({
      status: 200,
      body: { saved: true, repositories: ['frinyvonnick/Snotra'] },
    });
    expect(JSON.stringify(read.sent)).not.toContain(token);

    const other = call('user-2');
    await handlers.read(other.request, other.response);
    expect(other.sent.body).toEqual({ saved: false, repositories: [] });
  });

  it('refuses a token or repositories out of the executor shapes, and saves nothing', async () => {
    const store = memoryStore();
    const handlers = createGitHubCredentialsHandlers({
      readUserCredential: store.read,
      saveUserCredential: store.save,
      removeUserCredential: store.remove,
    });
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

  it('answers an error, never a success, when the store does not save', async () => {
    const store = memoryStore();
    const handlers = createGitHubCredentialsHandlers({
      readUserCredential: store.read,
      saveUserCredential: async () => new Error('encryption failed'),
      removeUserCredential: async () => new Error('database down'),
    });
    const saved = call('user-1', { token, repositories: 'owner/name' });
    await handlers.save(saved.request, saved.response);
    expect(saved.sent).toEqual({ status: 500, body: { error: 'not_saved' } });
    const removed = call('user-1');
    await handlers.remove(removed.request, removed.response);
    expect(removed.sent).toEqual({ status: 500, body: { error: 'not_removed' } });
  });

  it('removes both values of the person', async () => {
    const store = memoryStore();
    const handlers = createGitHubCredentialsHandlers({
      readUserCredential: store.read,
      saveUserCredential: store.save,
      removeUserCredential: store.remove,
    });
    const saved = call('user-1', { token, repositories: 'owner/name' });
    await handlers.save(saved.request, saved.response);
    const removed = call('user-1');
    await handlers.remove(removed.request, removed.response);
    expect(removed.sent).toEqual({ status: 200, body: { saved: false, repositories: [] } });
    expect(store.values.size).toBe(0);
  });

  it('answers 401 without a signed-in person', async () => {
    const handlers = createGitHubCredentialsHandlers({
      readUserCredential: memoryStore().read,
      saveUserCredential: memoryStore().save,
      removeUserCredential: memoryStore().remove,
    });
    const read = call(undefined);
    await handlers.read(read.request, read.response);
    expect(read.sent).toEqual({ status: 401, body: { error: 'unauthenticated' } });
  });
});
