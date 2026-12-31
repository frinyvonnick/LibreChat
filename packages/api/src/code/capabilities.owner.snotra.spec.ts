import { generateKeyPairSync } from 'crypto';
import type { AppConfig } from '@librechat/data-schemas';
import type { CodeExecutionContext, CodeEnvironmentConfig } from '~/agents/execution';
import {
  resolveCodeExecutionWorkspaceContext,
  supportsProgrammaticCodeExecution,
} from './capabilities';

/** Snotra: the code relay serves each Logto account its own machines; the status request names the account. */
const context: CodeExecutionContext = {
  baseUrl: 'https://bridge.example',
  codeSessionKey: 'session',
  executionProfile: 'stateful',
  statefulSessions: true,
  environmentId: 'personal',
  environmentType: 'attached',
  bridgeWorkerId: 'worker',
};
const environments: CodeEnvironmentConfig[] = [
  {
    id: 'personal',
    name: 'Personal',
    type: 'attached',
    owner: 'principal',
    baseURL: context.baseUrl,
    workerId: 'worker',
    controlPlaneId: 'control-plane',
  },
  {
    id: 'control-plane',
    name: 'Control plane',
    type: 'attached',
    owner: 'deployment',
    baseURL: context.baseUrl,
    pairing: { allowPrincipalWorkers: true, tokenEnv: 'TEST_CODE_OWNER_TOKEN' },
  },
];
const getAppConfig = jest.fn(
  async () =>
    ({
      endpoints: { agents: { statefulCodeSessions: { environments: [environments[1]] } } },
    }) as AppConfig,
);

const accountStatus = () =>
  new Response(
    JSON.stringify({
      protocolVersion: 1,
      workerId: 'worker',
      online: true,
      ready: true,
      leaseExpiresInMs: 45_000,
      capabilities: {
        statefulWorkspace: true,
        sandboxProfile: 'native-srt',
        runtimes: ['bash'],
        workspaceTools: {
          protocolVersion: 1,
          operations: ['read_file', 'list_files', 'execute_command'],
          workspaces: [{ id: 'vm:recette', name: 'vm · recette' }],
        },
      },
    }),
  );

const SIGNING_ENV = [
  'CODEAPI_AUTH_PROVIDER',
  'CODEAPI_JWT_PRIVATE_JWK_JSON',
  'CODEAPI_JWT_KID',
] as const;

beforeEach(() => {
  process.env.CODEAPI_AUTH_PROVIDER = 'librechat-jwt';
  process.env.CODEAPI_JWT_PRIVATE_JWK_JSON = JSON.stringify(
    generateKeyPairSync('ed25519').privateKey.export({ format: 'jwk' }),
  );
  process.env.CODEAPI_JWT_KID = 'test-kid';
});

afterEach(() => {
  delete process.env.TEST_CODE_OWNER_TOKEN;
  for (const key of SIGNING_ENV) delete process.env[key];
  jest.restoreAllMocks();
});

function claimsOf(token: string | null): Record<string, unknown> {
  return JSON.parse(
    Buffer.from((token ?? '').split('.')[1] ?? '', 'base64url').toString('utf8'),
  ) as Record<string, unknown>;
}

it('asks the relay for the calling account’s machines, and keeps that account on the context for later probes', async () => {
  process.env.TEST_CODE_OWNER_TOKEN = `owner-${Math.random()}`;
  const fetchSpy = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => accountStatus());
  const resolved = await resolveCodeExecutionWorkspaceContext({
    context,
    requestedSelections: [{ environmentId: 'personal', workspaceId: 'vm:recette' }],
    environments,
    getAppConfig,
    ownerSubject: 'snotradev-logto',
    ownerUserId: 'snotradev-id',
  });
  await supportsProgrammaticCodeExecution(resolved, environments, getAppConfig);

  expect(resolved.codeWorkspace?.workspaceId).toBe('vm:recette');
  expect(resolved.ownerSubject).toBe('snotradev-logto');
  expect(fetchSpy.mock.calls.length).toBeGreaterThan(0);
  for (const call of fetchSpy.mock.calls) {
    const headers = new Headers(call[1]?.headers);
    expect(headers.has('x-code-owner-subject')).toBe(false);
    expect(claimsOf(headers.get('x-code-owner-token'))).toMatchObject({
      aud: 'snotra-relay-account',
      sub: 'snotradev-id',
      logto_subject: 'snotradev-logto',
    });
  }
  expect(JSON.stringify(resolved)).not.toContain('x-code-owner-token');
});

it('keeps the status probe working without an account token when Code API signing is off', async () => {
  process.env.TEST_CODE_OWNER_TOKEN = `owner-${Math.random()}`;
  process.env.CODEAPI_AUTH_PROVIDER = 'legacy-api-key';
  const fetchSpy = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => accountStatus());
  const resolved = await resolveCodeExecutionWorkspaceContext({
    context,
    requestedSelections: [{ environmentId: 'personal', workspaceId: 'vm:recette' }],
    environments,
    getAppConfig,
    ownerSubject: 'yvonnick-logto',
    ownerUserId: 'yvonnick-id',
  });

  expect(resolved.codeWorkspace?.workspaceId).toBe('vm:recette');
  expect(fetchSpy.mock.calls.length).toBeGreaterThan(0);
  for (const call of fetchSpy.mock.calls) {
    expect(new Headers(call[1]?.headers).has('x-code-owner-token')).toBe(false);
  }
});
