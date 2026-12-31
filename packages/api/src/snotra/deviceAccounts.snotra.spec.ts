import { generateKeyPairSync, verify as cryptoVerify } from 'crypto';
import type { KeyObject } from 'crypto';
import type { ServerRequest } from '~/types';
import { codeOwnerOf, deviceNameOf, mintRelayAccountToken } from './deviceAccounts';
import { mintCodeApiToken } from '~/auth/codeapi';

jest.mock(
  '@librechat/data-schemas',
  () => ({ getTenantId: jest.fn(), SYSTEM_TENANT_ID: '__SYSTEM__' }),
  { virtual: true },
);

const ENV_KEYS = [
  'CODEAPI_AUTH_PROVIDER',
  'CODEAPI_JWT_ENABLED',
  'CODEAPI_JWT_PRIVATE_JWK_JSON',
  'CODEAPI_JWT_ALGORITHM',
  'CODEAPI_JWT_KID',
  'CODEAPI_JWT_ISSUER',
  'CODEAPI_JWT_AUDIENCE',
  'CODEAPI_JWT_TTL_SECONDS',
  'RELAY_ACCOUNT_JWT_AUDIENCE',
] as const;

type Claims = Record<string, unknown>;

function decodeToken(token: string): {
  header: Claims;
  claims: Claims;
  signingInput: string;
  signature: Buffer;
} {
  const [header, payload, signature] = token.split('.') as [string, string, string];
  return {
    header: JSON.parse(Buffer.from(header, 'base64url').toString('utf8')) as Claims,
    claims: JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Claims,
    signingInput: `${header}.${payload}`,
    signature: Buffer.from(signature, 'base64url'),
  };
}

function baseRequest(overrides: Record<string, unknown> = {}): ServerRequest {
  return {
    user: {
      _id: { toString: () => 'user_123' },
      tenantId: 'tenant_abc',
      role: 'USER',
      provider: 'local',
      ...overrides,
    },
    body: {},
    headers: {},
  } as unknown as ServerRequest;
}

describe('Snotra: devices per account, the signed account', () => {
  const originalEnv = new Map<string, string | undefined>(
    ENV_KEYS.map((key) => [key, process.env[key]]),
  );
  let publicKey: KeyObject;

  beforeEach(() => {
    const keyPair = generateKeyPairSync('ed25519');
    publicKey = keyPair.publicKey;
    process.env.CODEAPI_AUTH_PROVIDER = 'librechat-jwt';
    process.env.CODEAPI_JWT_PRIVATE_JWK_JSON = JSON.stringify(
      keyPair.privateKey.export({ format: 'jwk' }),
    );
    process.env.CODEAPI_JWT_ALGORITHM = 'EdDSA';
    process.env.CODEAPI_JWT_KID = 'test-kid';
    process.env.CODEAPI_JWT_ISSUER = 'librechat';
    process.env.CODEAPI_JWT_AUDIENCE = 'codeapi';
    process.env.CODEAPI_JWT_TTL_SECONDS = '300';
    delete process.env.CODEAPI_JWT_ENABLED;
    delete process.env.RELAY_ACCOUNT_JWT_AUDIENCE;
  });

  afterAll(() => {
    for (const key of ENV_KEYS) {
      const value = originalEnv.get(key);
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it('signs the Logto account of an OpenID user as logto_subject in the Code API token, so the code relay routes to that account only', async () => {
    const yvonnick = await mintCodeApiToken(baseRequest({ openidId: 'yvonnick-logto' }), 'worker');
    const snotraDev = await mintCodeApiToken(
      baseRequest({ openidId: 'snotradev-logto' }),
      'worker',
    );

    expect(decodeToken(yvonnick).claims.logto_subject).toBe('yvonnick-logto');
    expect(decodeToken(snotraDev).claims.logto_subject).toBe('snotradev-logto');
  });

  it('signs no logto_subject in the Code API token of a user without an OpenID account', async () => {
    expect(decodeToken(await mintCodeApiToken(baseRequest(), 'worker')).claims).not.toHaveProperty(
      'logto_subject',
    );
  });

  it('signs a short-lived relay account token binding the user and Logto account to the relay audience', () => {
    const token = mintRelayAccountToken({ id: 'user_123', openidId: 'yvonnick-logto' });
    const { header, claims, signingInput, signature } = decodeToken(token);

    expect(header).toMatchObject({ alg: 'EdDSA', kid: 'test-kid' });
    expect(claims).toMatchObject({
      iss: 'librechat',
      aud: 'snotra-relay-account',
      sub: 'user_123',
      logto_subject: 'yvonnick-logto',
    });
    expect(Number(claims.exp) - Number(claims.iat)).toBeLessThanOrEqual(300);
    expect(cryptoVerify(null, Buffer.from(signingInput), publicKey, signature)).toBe(true);
    expect(claims).not.toHaveProperty('code_worker_id');

    process.env.RELAY_ACCOUNT_JWT_AUDIENCE = 'other-relay';
    expect(
      decodeToken(mintRelayAccountToken({ id: 'user_123', openidId: 'yvonnick-logto' })).claims.aud,
    ).toBe('other-relay');
  });

  it('refuses, by name, a relay account token for a user without a Logto account or with a malformed one', () => {
    for (const openidId of [undefined, '', '{{LIBRECHAT_USER_OPENIDID}}', 'a b']) {
      expect(() => mintRelayAccountToken({ id: 'user_123', openidId })).toThrow(/Logto account/);
    }
    expect(() => mintRelayAccountToken(undefined)).toThrow(/Logto account/);
    expect(() => mintRelayAccountToken({ openidId: 'yvonnick-logto' })).toThrow(/canonical id/);
  });

  it('refuses a relay account token when Code API JWT signing is off, never an empty token', () => {
    process.env.CODEAPI_AUTH_PROVIDER = 'legacy-api-key';
    expect(() => mintRelayAccountToken({ id: 'user_123', openidId: 'yvonnick-logto' })).toThrow(
      /signing/,
    );
  });

  it('names the account of a code relay status request by its signed token, and nothing for a user without one', () => {
    const owner = codeOwnerOf({ id: 'user_123', openidId: 'yvonnick-logto' });
    expect(owner.ownerSubject).toBe('yvonnick-logto');
    expect(decodeToken(owner.ownerToken ?? '').claims).toMatchObject({
      sub: 'user_123',
      logto_subject: 'yvonnick-logto',
    });
    expect(codeOwnerOf({ id: 'user_123' })).toEqual({});
    expect(codeOwnerOf(undefined)).toEqual({});
  });

  it('sends a code relay status request without an account token when none can be signed, never failing it', () => {
    process.env.CODEAPI_AUTH_PROVIDER = 'legacy-api-key';
    expect(codeOwnerOf({ id: 'user_123', openidId: 'yvonnick-logto' })).toEqual({
      ownerSubject: 'yvonnick-logto',
    });
    process.env.CODEAPI_AUTH_PROVIDER = 'librechat-jwt';
    expect(codeOwnerOf({ id: 'user_123', openidId: 'a b' })).toEqual({ ownerSubject: 'a b' });
    expect(codeOwnerOf({ openidId: 'yvonnick-logto' })).toEqual({ ownerSubject: 'yvonnick-logto' });
  });

  it('keeps a machine name only in the relay device shape', () => {
    expect(deviceNameOf('mac')).toBe('mac');
    for (const name of ['pc:other-account', '', 'a'.repeat(33), 42, { name: 'mac' }]) {
      expect(deviceNameOf(name)).toBeUndefined();
    }
  });
});
