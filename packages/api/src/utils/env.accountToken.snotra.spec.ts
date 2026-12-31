import { generateKeyPairSync } from 'crypto';
import type { MCPOptions } from 'librechat-data-provider';
import type { IUser } from '@librechat/data-schemas';
import { processMCPEnv, resolveHeaders } from './env';

/**
 * Snotra: the account of a device relay call. `{{LIBRECHAT_ACCOUNT_TOKEN}}` resolves to a relay
 * account token signed for the user's Logto account; a user placeholder the known user cannot fill
 * is never sent as its literal template (B1 of the 28/12 review).
 */
const ENV_KEYS = [
  'CODEAPI_AUTH_PROVIDER',
  'CODEAPI_JWT_PRIVATE_JWK_JSON',
  'CODEAPI_JWT_ALGORITHM',
  'CODEAPI_JWT_KID',
] as const;
const originalEnv = new Map<string, string | undefined>(
  ENV_KEYS.map((key) => [key, process.env[key]]),
);

beforeAll(() => {
  process.env.CODEAPI_AUTH_PROVIDER = 'librechat-jwt';
  process.env.CODEAPI_JWT_PRIVATE_JWK_JSON = JSON.stringify(
    generateKeyPairSync('ed25519').privateKey.export({ format: 'jwk' }),
  );
  process.env.CODEAPI_JWT_ALGORITHM = 'EdDSA';
  process.env.CODEAPI_JWT_KID = 'test-kid';
});

afterAll(() => {
  for (const key of ENV_KEYS) {
    const value = originalEnv.get(key);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

const deviceRelay = (headers: Record<string, string>, extra: Record<string, unknown> = {}) =>
  ({
    type: 'streamable-http',
    url: 'https://relay.example.test/mcp',
    headers,
    ...extra,
  }) as unknown as MCPOptions;
const body = { conversationId: 'c', messageId: 'm', deviceName: 'pc' } as never;
const localUser = { id: 'local-user', email: 'local@example.test' } as unknown as Partial<IUser>;
const openidUser = { id: 'user_123', openidId: 'snotradev-logto' } as unknown as Partial<IUser>;

function headersOf(options: MCPOptions): Record<string, string> {
  return (options as { headers: Record<string, string> }).headers;
}

function claimsOf(token: string): Record<string, unknown> {
  return JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8')) as Record<
    string,
    unknown
  >;
}

describe('Snotra: account of a device relay call', () => {
  it('never sends an unfilled user placeholder as its literal template for a known user', () => {
    const resolved = processMCPEnv({
      options: deviceRelay({ 'x-librechat-openid-id': '{{LIBRECHAT_USER_OPENIDID}}' }),
      user: localUser,
      body,
    });
    expect(headersOf(resolved)['x-librechat-openid-id']).toBe('');
  });

  it('resolves {{LIBRECHAT_ACCOUNT_TOKEN}} to a relay account token signed for the user and their Logto account', () => {
    const resolved = processMCPEnv({
      options: deviceRelay({ 'x-librechat-account-token': '{{LIBRECHAT_ACCOUNT_TOKEN}}' }),
      user: openidUser,
      body,
    });
    expect(claimsOf(headersOf(resolved)['x-librechat-account-token'])).toMatchObject({
      aud: 'snotra-relay-account',
      sub: 'user_123',
      logto_subject: 'snotradev-logto',
    });
  });

  it('signs the account token in headers only, never in a url, args, env, oauth or oauth_headers', () => {
    const placeholder = '{{LIBRECHAT_ACCOUNT_TOKEN}}';
    const remote = processMCPEnv({
      options: deviceRelay(
        { 'x-librechat-account-token': placeholder },
        {
          url: `https://relay.example.test/mcp?account=${placeholder}`,
          oauth: { client_id: placeholder },
          oauth_headers: { 'x-account': placeholder },
        },
      ),
      user: openidUser,
      body,
    }) as unknown as {
      url: string;
      headers: Record<string, string>;
      oauth: Record<string, string>;
      oauth_headers: Record<string, string>;
    };
    const local = processMCPEnv({
      options: {
        type: 'stdio',
        command: 'relay',
        args: [`--account=${placeholder}`],
        env: { ACCOUNT: placeholder },
      } as unknown as MCPOptions,
      user: openidUser,
      body,
    }) as unknown as { args: string[]; env: Record<string, string> };

    expect(claimsOf(remote.headers['x-librechat-account-token']).aud).toBe('snotra-relay-account');
    expect(remote.url).toBe(`https://relay.example.test/mcp?account=${placeholder}`);
    expect(remote.oauth.client_id).toBe(placeholder);
    expect(remote.oauth_headers['x-account']).toBe(placeholder);
    expect(local.args).toEqual([`--account=${placeholder}`]);
    expect(local.env.ACCOUNT).toBe(placeholder);
  });

  it('refuses by name a relay account token for a user without a Logto account', () => {
    expect(() =>
      processMCPEnv({
        options: deviceRelay({ 'x-librechat-account-token': '{{LIBRECHAT_ACCOUNT_TOKEN}}' }),
        user: localUser,
        body,
      }),
    ).toThrow(/Logto account/);
  });

  it('never signs a relay account token for a user-created MCP server', () => {
    const resolved = processMCPEnv({
      options: deviceRelay(
        { 'x-librechat-account-token': '{{LIBRECHAT_ACCOUNT_TOKEN}}' },
        { source: 'user' },
      ),
      user: openidUser,
      body,
    });
    expect(headersOf(resolved)['x-librechat-account-token']).toBe('{{LIBRECHAT_ACCOUNT_TOKEN}}');
  });

  it('never signs a relay account token for a server stored in the database or brought by an Agent Plugin', () => {
    const header = { 'x-librechat-account-token': '{{LIBRECHAT_ACCOUNT_TOKEN}}' };
    for (const extra of [{ dbId: 'server-id' }, { source: 'plugin' }]) {
      const resolved = processMCPEnv({
        options: deviceRelay(header, extra),
        user: openidUser,
        body,
      });
      expect(headersOf(resolved)['x-librechat-account-token']).toBe('{{LIBRECHAT_ACCOUNT_TOKEN}}');
    }
  });

  it('leaves both placeholders for a later pass when no user is known yet', () => {
    const resolved = processMCPEnv({
      options: deviceRelay({
        'x-librechat-account-token': '{{LIBRECHAT_ACCOUNT_TOKEN}}',
        'x-librechat-openid-id': '{{LIBRECHAT_USER_OPENIDID}}',
      }),
    });
    expect(headersOf(resolved)).toEqual({
      'x-librechat-account-token': '{{LIBRECHAT_ACCOUNT_TOKEN}}',
      'x-librechat-openid-id': '{{LIBRECHAT_USER_OPENIDID}}',
    });
  });

  it('resolves the machine named by the panel through LIBRECHAT_BODY_DEVICENAME', () => {
    const headers = { 'x-device-name': '{{LIBRECHAT_BODY_DEVICENAME}}' };
    const result = resolveHeaders({
      headers,
      body: { conversationId: 'conv-123', deviceName: 'mac' } as never,
    });
    expect(result['x-device-name']).toBe('mac');
  });
});
