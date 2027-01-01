/**
 * Fork (snotra) sre-git-push: the SRE agent pushes the commit it tested in the sandbox to a
 * `sre/<topic>` branch of GitHub, or to `main` to ship it to production (the executor takes only
 * a fast-forward from `origin/main` there), through the git relay of the Snotra executor, with
 * the GitHub token the person saved in their account. The sandbox never sees the token: it
 * travels in the `/exec` body, and the executor keeps it in its own process.
 *
 * - `snotra.gitPush.agentIds` names the agents whose `git_push` argument reaches `/exec`. For any
 *   other agent the argument is dropped, whatever the SDK version: the host parameters come last
 *   in the body, and an `undefined` field leaves the JSON. A listed agent gets the SDK's
 *   permission, {@link GIT_PUSH_ALLOWED}.
 * - The person's token and attached repositories go in the body of every sandbox call of that
 *   person (`github_token`, `github_repositories`), for the read relay as for the push. A token or
 *   repositories written by the model never do.
 * - A listed agent's `bash_tool` declares `git_push`, so its model knows the argument.
 *
 * The push itself stays with the executor (signed preview, then the push) and the approval card
 * of the Snotra hook on `git_push`.
 */
import { logger } from '@librechat/data-schemas';
import type { LCTool, LCToolRegistry } from '@librechat/agents';
import type { TGitPushConfig } from 'librechat-data-provider';

/** The plugin key under which the person's GitHub credentials are stored, encrypted. */
export const GITHUB_CREDENTIALS_PLUGIN_KEY = 'snotra_github';
export const GITHUB_TOKEN_AUTH_FIELD = 'SNOTRA_GITHUB_TOKEN';
export const GITHUB_REPOSITORIES_AUTH_FIELD = 'SNOTRA_GITHUB_REPOSITORIES';
/** Repositories attached to a token, at most; the executor refuses more. */
export const GITHUB_REPOSITORIES_MAX = 20;
/**
 * The SDK's permission for an agent's `git_push` (`GIT_PUSH_ALLOWED` of the SDK fork, from
 * `v4.2.31-snotra.6`). A registered symbol: `JSON.stringify` drops it, so an older SDK that
 * spreads every host parameter into the body never sends it.
 */
export const GIT_PUSH_ALLOWED: unique symbol = Symbol.for('librechat.snotra.gitPushAllowed');
/** Length of the commit SHA the executor accepts. */
const COMMIT_SHA_LENGTH = 40;

/** Same shapes as the executor (`code-interpreter/src/domain/git-credentials.ts` of Snotra). */
const TOKEN_PATTERN = /^[A-Za-z0-9_]{20,255}$/;
const REPOSITORY_PATTERN = /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/;
const GIT_SUFFIX = '.git';
const PARENT_SEGMENT = '..';
const BASH_TOOL_NAME = 'bash_tool';

export type GitHubCredentials = { token: string; repositories: string[] };

/** Reads one stored value of the person; `null` when none is saved. */
export type ReadUserCredential = (
  userId: string,
  authField: string,
  throwError: boolean,
  pluginKey: string,
) => Promise<string | null>;

export function isGitHubToken(value: unknown): value is string {
  return typeof value === 'string' && TOKEN_PATTERN.test(value);
}

function isRepository(value: string): boolean {
  return (
    REPOSITORY_PATTERN.test(value) &&
    !value.split('/').includes(PARENT_SEGMENT) &&
    !value.endsWith(GIT_SUFFIX)
  );
}

/**
 * `owner/name` entries, separated by commas, spaces or new lines, deduplicated; `undefined` when
 * one is out of shape, when there are none or more than {@link GITHUB_REPOSITORIES_MAX}.
 */
export function parseGitHubRepositories(value: unknown): string[] | undefined {
  if (typeof value !== 'string') return undefined;
  const repositories = [...new Set(value.split(/[\s,]+/).filter((entry) => entry !== ''))];
  if (repositories.length === 0 || repositories.length > GITHUB_REPOSITORIES_MAX) return undefined;
  return repositories.every(isRepository) ? repositories : undefined;
}

type CredentialRead =
  | { kind: 'absent' }
  | { kind: 'value'; value: string }
  | { kind: 'unreadable' };

async function readCredential(
  readUserCredential: ReadUserCredential,
  userId: string,
  authField: string,
): Promise<CredentialRead> {
  try {
    const value = await readUserCredential(userId, authField, true, GITHUB_CREDENTIALS_PLUGIN_KEY);
    return value == null ? { kind: 'absent' } : { kind: 'value', value };
  } catch (error) {
    if ((error as { code?: string })?.code === 'PLUGIN_AUTH_NOT_FOUND') return { kind: 'absent' };
    logger.warn('[snotra:gitPush] GitHub credential unreadable', {
      authField,
      message: (error as Error)?.message,
    });
    return { kind: 'unreadable' };
  }
}

/**
 * What the person's account holds: nothing; a token and repositories in the executor's shapes;
 * only one of them, or one out of shape (`incomplete`); or a store that could not be read.
 */
export type GitHubCredentialsInspection =
  | { state: 'none' }
  | { state: 'saved'; credentials: GitHubCredentials }
  | { state: 'incomplete'; repositories: string[] }
  | { state: 'unreadable' };

export async function inspectGitHubCredentials(
  userId: string,
  readUserCredential: ReadUserCredential,
): Promise<GitHubCredentialsInspection> {
  const [token, repositoryList] = await Promise.all([
    readCredential(readUserCredential, userId, GITHUB_TOKEN_AUTH_FIELD),
    readCredential(readUserCredential, userId, GITHUB_REPOSITORIES_AUTH_FIELD),
  ]);
  if (token.kind === 'unreadable' || repositoryList.kind === 'unreadable') {
    return { state: 'unreadable' };
  }
  if (token.kind === 'absent' && repositoryList.kind === 'absent') return { state: 'none' };
  const repositories =
    repositoryList.kind === 'value' ? parseGitHubRepositories(repositoryList.value) : undefined;
  if (token.kind === 'value' && isGitHubToken(token.value) && repositories != null) {
    return { state: 'saved', credentials: { token: token.value, repositories } };
  }
  return { state: 'incomplete', repositories: repositories ?? [] };
}

/** The person's saved token and repositories, or `undefined` unless both are saved and in shape. */
export async function readGitHubCredentials(
  userId: string | undefined,
  readUserCredential: ReadUserCredential,
): Promise<GitHubCredentials | undefined> {
  if (userId == null || userId === '') return undefined;
  const inspection = await inspectGitHubCredentials(userId, readUserCredential);
  if (inspection.state === 'saved') return inspection.credentials;
  if (inspection.state !== 'none') {
    logger.warn('[snotra:gitPush] GitHub credentials not usable; the call goes without them', {
      state: inspection.state,
    });
  }
  return undefined;
}

export function isGitPushAgent(
  agentId: string | undefined,
  config: Partial<TGitPushConfig> | undefined,
): boolean {
  return agentId != null && config?.agentIds?.includes(agentId) === true;
}

/**
 * The host parameters a sandbox code tool (`bash_tool`, `execute_code`) gets for this agent and
 * person. Spread last into the tool's parameters: each field the host does not grant is set to
 * `undefined`, which overrides what the model wrote and leaves the `/exec` body.
 */
export async function resolveGitExecutionParams(params: {
  agentId: string | undefined;
  userId: string | undefined;
  config: Partial<TGitPushConfig> | undefined;
  readUserCredential: ReadUserCredential;
}): Promise<Record<PropertyKey, unknown>> {
  const credentials = await readGitHubCredentials(params.userId, params.readUserCredential);
  const push = isGitPushAgent(params.agentId, params.config)
    ? { [GIT_PUSH_ALLOWED]: true }
    : { git_push: undefined };
  return {
    ...push,
    github_token: credentials?.token,
    github_repositories: credentials?.repositories,
  };
}

/** The description of `git_push` the model reads: the two calls of a push. */
const GIT_PUSH_DESCRIPTION = [
  'Push a commit you made and tested in the sandbox to GitHub, on a branch sre/<topic>, or on',
  'main to ship to production (fast-forward from origin/main only, every commit authored by',
  'agent-sre@snotra.invalid), of a repository attached to the person token. First call with',
  'repository, branch, commit and directory only: the executor returns a preview of the commits',
  'above dev, or above main for main, and a git_push',
  'line; nothing is pushed. To push, call again with that git_push line',
  'exactly as returned: the person approves on a card, then the executor pushes. In a call that',
  'carries git_push, the command is not run.',
].join(' ');

/** The `git_push` argument as the executor reads it (`parseGitPushDeclaration`). */
export const GIT_PUSH_PARAMETER: Readonly<Record<string, unknown>> = {
  type: 'object',
  description: GIT_PUSH_DESCRIPTION,
  properties: {
    repository: { type: 'string', description: 'GitHub repository, owner/name' },
    branch: {
      type: 'string',
      pattern: '^(?:sre/[a-z0-9-]+|main)$',
      description: 'sre/<topic>, or main to ship to production',
    },
    commit: {
      type: 'string',
      pattern: `^[0-9a-f]{${COMMIT_SHA_LENGTH}}$`,
      description: 'Full SHA of the commit to push',
    },
    directory: {
      type: 'string',
      description: 'Absolute path of the repository in the sandbox, under /mnt/data or /work',
    },
    base: { type: 'string', description: 'From the preview, unchanged' },
    stat: { type: 'string', description: 'From the preview, unchanged' },
    expires_at: { type: 'integer', description: 'From the preview, unchanged' },
    approval: { type: 'string', description: 'From the preview, unchanged' },
  },
  required: ['repository', 'branch', 'commit', 'directory'],
  additionalProperties: false,
};

type ToolSurface = { toolDefinitions: LCTool[]; toolRegistry: LCToolRegistry | undefined };

function withGitPushParameter(definition: LCTool): LCTool {
  const parameters = (definition.parameters ?? {}) as {
    properties?: Record<string, unknown>;
  };
  return {
    ...definition,
    parameters: {
      ...parameters,
      properties: { ...parameters.properties, git_push: GIT_PUSH_PARAMETER },
    } as unknown as LCTool['parameters'],
  };
}

/**
 * The tools a listed agent's model sees, its `bash_tool` declaring `git_push`; any other agent's
 * surface is returned as it is. The shared definitions stay untouched.
 */
export function gitPushToolSurface(
  agentId: string | undefined,
  config: Partial<TGitPushConfig> | undefined,
  surface: ToolSurface,
): ToolSurface {
  if (!isGitPushAgent(agentId, config)) return surface;
  const rewrite = (definition: LCTool): LCTool =>
    definition.name === BASH_TOOL_NAME ? withGitPushParameter(definition) : definition;
  const toolRegistry =
    surface.toolRegistry == null
      ? undefined
      : (new Map(
          Array.from(surface.toolRegistry, ([name, definition]) => [name, rewrite(definition)]),
        ) as LCToolRegistry);
  return { toolDefinitions: surface.toolDefinitions.map(rewrite), toolRegistry };
}
