/**
 * Fork (snotra) sre-git-push: the « GitHub token » of the person's account, behind
 * `/api/snotra/github-credentials`. The token is saved encrypted with the person's other tool
 * credentials and never sent back: reading says only its state (nothing, saved, half
 * saved, unreadable), and which repositories it is attached to. Each value is checked here, at the border, in the shapes the
 * executor accepts.
 */
import { logger } from '@librechat/data-schemas';
import type { Request, Response } from 'express';
import type { GitHubCredentialsInspection, ReadUserCredential } from './gitPush';
import {
  GITHUB_CREDENTIALS_PLUGIN_KEY,
  GITHUB_REPOSITORIES_AUTH_FIELD,
  GITHUB_TOKEN_AUTH_FIELD,
  parseGitHubRepositories,
  inspectGitHubCredentials,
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

/** What the row of the account shows: the state, and the repositories when they can be read. */
export type GitHubCredentialsStatus = {
  state: 'none' | 'saved' | 'incomplete' | 'unreadable';
  repositories: string[];
};

type AuthenticatedRequest = Request & { user?: { id?: string } };

async function succeeded(operation: Promise<unknown>): Promise<boolean> {
  try {
    return !((await operation) instanceof Error);
  } catch {
    return false;
  }
}

async function runAll(operations: Promise<unknown>[]): Promise<boolean> {
  const results = await Promise.allSettled(operations);
  return results.every(
    (result) => result.status === 'fulfilled' && !(result.value instanceof Error),
  );
}

function repositoriesOf(inspection: GitHubCredentialsInspection): string[] {
  if (inspection.state === 'saved') return inspection.credentials.repositories;
  if (inspection.state === 'incomplete') return inspection.repositories;
  return [];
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
      const inspection = await inspectGitHubCredentials(userId, dependencies.readUserCredential);
      const status: GitHubCredentialsStatus = {
        state: inspection.state,
        repositories: repositoriesOf(inspection),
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
      // Repositories first: when the token write fails, no new token is left without them.
      const saved =
        (await succeeded(
          dependencies.saveUserCredential(
            userId,
            GITHUB_REPOSITORIES_AUTH_FIELD,
            GITHUB_CREDENTIALS_PLUGIN_KEY,
            parsed.join(','),
            request,
          ),
        )) &&
        (await succeeded(
          dependencies.saveUserCredential(
            userId,
            GITHUB_TOKEN_AUTH_FIELD,
            GITHUB_CREDENTIALS_PLUGIN_KEY,
            token,
            request,
          ),
        ));
      if (!saved) {
        logger.error('[snotra:gitHubCredentials] GitHub credentials not saved');
        response.status(500).json({ error: 'not_saved' });
        return;
      }
      const status: GitHubCredentialsStatus = { state: 'saved', repositories: parsed };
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
      const status: GitHubCredentialsStatus = { state: 'none', repositories: [] };
      response.status(200).json(status);
    },
  };
}
