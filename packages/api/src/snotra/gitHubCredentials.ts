/**
 * Fork (snotra) sre-git-push: the « GitHub token » of the person's account, behind
 * `/api/snotra/github-credentials`. The token is saved encrypted with the person's other tool
 * credentials and never sent back: reading says only whether one is saved, and which
 * repositories it is attached to. Each value is checked here, at the border, in the shapes the
 * executor accepts.
 */
import { logger } from '@librechat/data-schemas';
import type { Request, Response } from 'express';
import type { ReadUserCredential } from './gitPush';
import {
  GITHUB_CREDENTIALS_PLUGIN_KEY,
  GITHUB_REPOSITORIES_AUTH_FIELD,
  GITHUB_TOKEN_AUTH_FIELD,
  parseGitHubRepositories,
  readGitHubCredentials,
  isGitHubToken,
} from './gitPush';

/**
 * Saves one value, encrypted; an `Error` returned (not thrown) means nothing was saved. The request
 * gives the route the install's `credentials.writeFormat`.
 */
export type SaveUserCredential = (
  userId: string,
  authField: string,
  pluginKey: string,
  value: string,
  request: Request,
) => Promise<unknown>;
/** Removes one value; an `Error` returned (not thrown) means it may still be there. */
export type RemoveUserCredential = (
  userId: string,
  authField: string,
  all: boolean,
  pluginKey: string,
) => Promise<unknown>;

export type GitHubCredentialsStatus = { saved: boolean; repositories: string[] };

type AuthenticatedRequest = Request & { user?: { id?: string } };

async function runAll(operations: Promise<unknown>[]): Promise<boolean> {
  const results = await Promise.allSettled(operations);
  return results.every(
    (result) => result.status === 'fulfilled' && !(result.value instanceof Error),
  );
}

type Handler = (request: AuthenticatedRequest, response: Response) => Promise<void>;

export function createGitHubCredentialsHandlers(dependencies: {
  readUserCredential: ReadUserCredential;
  saveUserCredential: SaveUserCredential;
  removeUserCredential: RemoveUserCredential;
}): { read: Handler; save: Handler; remove: Handler } {
  const userIdOf = (request: AuthenticatedRequest, response: Response): string | undefined => {
    const userId = request.user?.id;
    if (typeof userId !== 'string' || userId === '') {
      response.status(401).json({ error: 'unauthenticated' });
      return undefined;
    }
    return userId;
  };

  return {
    async read(request: AuthenticatedRequest, response: Response): Promise<void> {
      const userId = userIdOf(request, response);
      if (userId == null) return;
      const credentials = await readGitHubCredentials(userId, dependencies.readUserCredential);
      const status: GitHubCredentialsStatus = {
        saved: credentials != null,
        repositories: credentials?.repositories ?? [],
      };
      response.status(200).json(status);
    },

    async save(request: AuthenticatedRequest, response: Response): Promise<void> {
      const userId = userIdOf(request, response);
      if (userId == null) return;
      const { token, repositories } = (request.body ?? {}) as Record<string, unknown>;
      if (!isGitHubToken(token)) {
        response.status(400).json({ error: 'invalid_token' });
        return;
      }
      const parsed = parseGitHubRepositories(repositories);
      if (parsed == null) {
        response.status(400).json({ error: 'invalid_repositories' });
        return;
      }
      const saved = await runAll([
        dependencies.saveUserCredential(
          userId,
          GITHUB_TOKEN_AUTH_FIELD,
          GITHUB_CREDENTIALS_PLUGIN_KEY,
          token,
          request,
        ),
        dependencies.saveUserCredential(
          userId,
          GITHUB_REPOSITORIES_AUTH_FIELD,
          GITHUB_CREDENTIALS_PLUGIN_KEY,
          parsed.join(','),
          request,
        ),
      ]);
      if (!saved) {
        logger.error('[snotra:gitHubCredentials] GitHub credentials not saved');
        response.status(500).json({ error: 'not_saved' });
        return;
      }
      const status: GitHubCredentialsStatus = { saved: true, repositories: parsed };
      response.status(200).json(status);
    },

    async remove(request: AuthenticatedRequest, response: Response): Promise<void> {
      const userId = userIdOf(request, response);
      if (userId == null) return;
      const removed = await runAll(
        [GITHUB_TOKEN_AUTH_FIELD, GITHUB_REPOSITORIES_AUTH_FIELD].map((authField) =>
          dependencies.removeUserCredential(
            userId,
            authField,
            false,
            GITHUB_CREDENTIALS_PLUGIN_KEY,
          ),
        ),
      );
      if (!removed) {
        logger.error('[snotra:gitHubCredentials] GitHub credentials not removed');
        response.status(500).json({ error: 'not_removed' });
        return;
      }
      const status: GitHubCredentialsStatus = { saved: false, repositories: [] };
      response.status(200).json(status);
    },
  };
}
