import { createServer } from 'node:http';
import { createBashExecutionTool, createCodeExecutionTool } from '@librechat/agents';
import type { LCTool, LCToolRegistry } from '@librechat/agents';
import type { RunnableConfig } from '@langchain/core/runnables';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import type { ReadUserCredential } from './gitPush';
import {
  GITHUB_CREDENTIALS_PLUGIN_KEY,
  GITHUB_REPOSITORIES_AUTH_FIELD,
  GITHUB_TOKEN_AUTH_FIELD,
  GIT_PUSH_PARAMETER,
  gitPushToolSurface,
  resolveGitExecutionParams,
} from './gitPush';

const sreAgentId = 'agent_sre';
const otherAgentId = 'agent_other';
const config = { agentIds: [sreAgentId] };
/** Placeholders in the executor's token shape; never a real token. */
const savedToken = `placeholder_${'s'.repeat(20)}`;
const modelToken = `placeholder_${'m'.repeat(20)}`;
const gitPush = {
  repository: 'frinyvonnick/Snotra',
  branch: 'sre/fix-relay',
  commit: 'a'.repeat(40),
  directory: '/mnt/data/snotra',
};

function credentialStore(values: Record<string, string>): ReadUserCredential {
  return async (_userId, authField, _throwError, pluginKey) => {
    if (pluginKey !== GITHUB_CREDENTIALS_PLUGIN_KEY || !(authField in values)) {
      throw Object.assign(new Error('not found'), { code: 'PLUGIN_AUTH_NOT_FOUND' });
    }
    return values[authField];
  };
}

const savedCredentials = credentialStore({
  [GITHUB_TOKEN_AUTH_FIELD]: savedToken,
  [GITHUB_REPOSITORIES_AUTH_FIELD]: 'frinyvonnick/Snotra',
});
const nothingSaved = credentialStore({});

describe('sre-git-push: the sandbox call of an agent (fork snotra)', () => {
  const recordedBodies: Record<string, unknown>[] = [];
  let server: Server;
  let baseUrl = '';

  beforeAll(async () => {
    server = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        recordedBodies.push(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        response.writeHead(200, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify({ session_id: 's1', stdout: 'ok', stderr: '', files: [] }));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  afterEach(() => {
    recordedBodies.length = 0;
  });

  const toolConfig = { toolCall: {} } as unknown as RunnableConfig;

  async function bashCall(
    agentId: string,
    readUserCredential: ReadUserCredential,
    modelArguments: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const hostParams = await resolveGitExecutionParams({
      agentId,
      userId: 'user-1',
      config,
      readUserCredential,
    });
    await createBashExecutionTool({ baseUrl, ...hostParams }).invoke(
      { command: 'git log -1', ...modelArguments },
      toolConfig,
    );
    return recordedBodies[recordedBodies.length - 1];
  }

  it('sends to /exec the git_push written by a listed agent', async () => {
    const body = await bashCall(sreAgentId, savedCredentials, { git_push: gitPush });
    expect(body.git_push).toEqual(gitPush);
  });

  it('sends no permission flag to /exec, only the fields the executor reads', async () => {
    const body = await bashCall(sreAgentId, savedCredentials, { git_push: gitPush });
    expect(Object.keys(body).sort()).toEqual(
      ['code', 'git_push', 'github_repositories', 'github_token', 'lang'].sort(),
    );
  });

  it('drops the git_push written by an agent outside the list', async () => {
    const body = await bashCall(otherAgentId, savedCredentials, { git_push: gitPush });
    expect('git_push' in body).toBe(false);
  });

  it('drops git_push for every agent when snotra.gitPush is not set', async () => {
    const hostParams = await resolveGitExecutionParams({
      agentId: sreAgentId,
      userId: 'user-1',
      config: undefined,
      readUserCredential: savedCredentials,
    });
    await createCodeExecutionTool({ baseUrl, ...hostParams }).invoke(
      { lang: 'bash', code: 'git log -1', git_push: gitPush } as never,
      toolConfig,
    );
    expect('git_push' in recordedBodies[0]).toBe(false);
  });

  it('sends the token and repositories saved in the person account, for any agent', async () => {
    const body = await bashCall(otherAgentId, savedCredentials, {});
    expect(body.github_token).toBe(savedToken);
    expect(body.github_repositories).toEqual(['frinyvonnick/Snotra']);
  });

  it('never sends a token or repositories written by the model', async () => {
    const body = await bashCall(sreAgentId, nothingSaved, {
      github_token: modelToken,
      github_repositories: ['attacker/repository'],
    });
    expect('github_token' in body).toBe(false);
    expect('github_repositories' in body).toBe(false);
    const overridden = await bashCall(sreAgentId, savedCredentials, {
      github_token: modelToken,
      github_repositories: ['attacker/repository'],
    });
    expect(overridden.github_token).toBe(savedToken);
    expect(overridden.github_repositories).toEqual(['frinyvonnick/Snotra']);
  });
});

describe('sre-git-push: the saved credentials (fork snotra)', () => {
  it('sends nothing when the saved token or repositories are out of shape', async () => {
    const stores: Record<string, string>[] = [
      { [GITHUB_TOKEN_AUTH_FIELD]: 'short', [GITHUB_REPOSITORIES_AUTH_FIELD]: 'owner/name' },
      { [GITHUB_TOKEN_AUTH_FIELD]: savedToken, [GITHUB_REPOSITORIES_AUTH_FIELD]: '../escape' },
      { [GITHUB_TOKEN_AUTH_FIELD]: savedToken },
    ];
    for (const values of stores) {
      const params = await resolveGitExecutionParams({
        agentId: sreAgentId,
        userId: 'user-1',
        config,
        readUserCredential: credentialStore(values),
      });
      expect(params.github_token).toBeUndefined();
      expect(params.github_repositories).toBeUndefined();
    }
  });

  it('sends nothing, and fails no call, when the store cannot be read', async () => {
    const params = await resolveGitExecutionParams({
      agentId: sreAgentId,
      userId: 'user-1',
      config,
      readUserCredential: async () => {
        throw new Error('decryption failed');
      },
    });
    expect(params.github_token).toBeUndefined();
    expect(params.github_repositories).toBeUndefined();
  });
});

describe('sre-git-push: the bash_tool a model sees (fork snotra)', () => {
  const bashTool: LCTool = {
    name: 'bash_tool',
    description: 'Runs bash',
    parameters: {
      type: 'object',
      properties: { command: { type: 'string' } },
      required: ['command'],
    },
  } as LCTool;
  const readFile: LCTool = { name: 'read_file', description: 'Reads', parameters: {} } as LCTool;

  it('declares git_push on the bash_tool of a listed agent, and nowhere else', () => {
    const registry = new Map([['bash_tool', bashTool]]) as LCToolRegistry;
    const surface = gitPushToolSurface(sreAgentId, config, {
      toolDefinitions: [bashTool, readFile],
      toolRegistry: registry,
    });
    const [bash, read] = surface.toolDefinitions;
    const properties = (bash.parameters as { properties: Record<string, unknown> }).properties;
    expect(properties.git_push).toEqual(GIT_PUSH_PARAMETER);
    expect(properties.command).toEqual({ type: 'string' });
    expect(read).toBe(readFile);
    expect(surface.toolRegistry?.get('bash_tool')).toEqual(bash);
    expect((bashTool.parameters as { properties: object }).properties).not.toHaveProperty(
      'git_push',
    );
  });

  it('lets the SRE agent name dev, main or sre/<topic> as the branch, and no other', () => {
    const surface = gitPushToolSurface(sreAgentId, config, {
      toolDefinitions: [bashTool],
      toolRegistry: undefined,
    });
    const properties = (
      surface.toolDefinitions[0].parameters as unknown as {
        properties: { git_push: { properties: { branch: { pattern: string } } } };
      }
    ).properties;
    /** JSON Schema `pattern` is an ECMA-262 regular expression, as the model provider reads it. */
    const branchPattern = new RegExp(properties.git_push.properties.branch.pattern, 'u');
    const accepted = ['dev', 'main', 'sre/x', 'sre/fix-relay'].filter((branch) =>
      branchPattern.test(branch),
    );
    expect(accepted).toEqual(['dev', 'main', 'sre/x', 'sre/fix-relay']);
    const outside = [
      'Dev',
      'dev/x',
      'snotra',
      'mainline',
      'main/x',
      'origin/main',
      'xmain',
      'sre/',
      'sre/Fix',
      'x/sre/y',
    ];
    const refused = outside.filter((branch) => !branchPattern.test(branch));
    expect(refused).toEqual(outside);
  });

  it('leaves the surface of any other agent as it is', () => {
    const surface = { toolDefinitions: [bashTool], toolRegistry: undefined };
    expect(gitPushToolSurface(otherAgentId, config, surface)).toBe(surface);
    expect(gitPushToolSurface(sreAgentId, undefined, surface)).toBe(surface);
  });

  it('tells the model one call, no card, and a fast-forward on dev and main', () => {
    const surface = gitPushToolSurface(sreAgentId, config, {
      toolDefinitions: [bashTool],
      toolRegistry: undefined,
    });
    /** What the model reads is the description as it is sent, so the test reads it there. */
    const gitPush = (
      surface.toolDefinitions[0].parameters as unknown as {
        properties: { git_push: { description: string } };
      }
    ).properties.git_push;
    expect(gitPush.description).toContain('One call');
    expect(gitPush.description).toContain('without approval card');
    expect(gitPush.description).toContain('fast-forward only on dev and main');
    expect(gitPush.description).toContain('main to ship to production');
    expect(gitPush.description).toContain('on dev');
  });

  it('asks for the four fields the executor reads, and no preview field', () => {
    const surface = gitPushToolSurface(sreAgentId, config, {
      toolDefinitions: [bashTool],
      toolRegistry: undefined,
    });
    const gitPush = (
      surface.toolDefinitions[0].parameters as unknown as {
        properties: { git_push: { properties: object; required: string[] } };
      }
    ).properties.git_push;
    expect(Object.keys(gitPush.properties)).toEqual([
      'repository',
      'branch',
      'commit',
      'directory',
    ]);
    expect(gitPush.properties).not.toHaveProperty('base');
    expect(gitPush.properties).not.toHaveProperty('stat');
    expect(gitPush.properties).not.toHaveProperty('expires_at');
    expect(gitPush.properties).not.toHaveProperty('approval');
    expect(gitPush.required).toEqual(['repository', 'branch', 'commit', 'directory']);
  });
});
