import { generateKeyPairSync } from 'crypto';
import { buildMCPToolReviewAuthority } from './approval';

/**
 * Snotra: the account token is a fresh bearer at each resolution (`jti`, `iat`), not authority.
 * The approval authority of a device relay must not change from one computation to the next, or
 * each tool of the relay would lose its approval (I1 of the 31/12 review).
 */
const SIGNING_ENV = [
  'CODEAPI_AUTH_PROVIDER',
  'CODEAPI_JWT_PRIVATE_JWK_JSON',
  'CODEAPI_JWT_ALGORITHM',
  'CODEAPI_JWT_KID',
] as const;
const originalEnv = new Map<string, string | undefined>(
  SIGNING_ENV.map((key) => [key, process.env[key]]),
);

beforeEach(() => {
  process.env.CODEAPI_AUTH_PROVIDER = 'librechat-jwt';
  process.env.CODEAPI_JWT_PRIVATE_JWK_JSON = JSON.stringify(
    generateKeyPairSync('ed25519').privateKey.export({ format: 'jwk' }),
  );
  process.env.CODEAPI_JWT_ALGORITHM = 'EdDSA';
  process.env.CODEAPI_JWT_KID = 'test-kid';
});

afterAll(() => {
  for (const key of SIGNING_ENV) {
    const value = originalEnv.get(key);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

const deviceRelay = {
  type: 'streamable-http' as const,
  source: 'yaml' as const,
  url: 'https://relay.example.test/mcp',
  headers: { 'x-librechat-account-token': '{{LIBRECHAT_ACCOUNT_TOKEN}}' },
};
const user = { id: 'user_123', openidId: 'snotradev-logto' };

describe('Snotra: approval authority of a device relay', () => {
  it('gives the same authority on two successive computations, whatever the account token', () => {
    const first = buildMCPToolReviewAuthority({ serverName: 'relay', config: deviceRelay, user });
    const second = buildMCPToolReviewAuthority({ serverName: 'relay', config: deviceRelay, user });

    expect(first).toEqual(expect.any(String));
    expect(second).toBe(first);
  });

  it('still binds the account: another person gets another authority', () => {
    expect(
      buildMCPToolReviewAuthority({ serverName: 'relay', config: deviceRelay, user }),
    ).not.toBe(
      buildMCPToolReviewAuthority({
        serverName: 'relay',
        config: deviceRelay,
        user: { id: 'user_456', openidId: 'yvonnick-logto' },
      }),
    );
  });

  it('computes the authority without signing, so it holds when Code API signing is off', () => {
    process.env.CODEAPI_AUTH_PROVIDER = 'legacy-api-key';
    expect(buildMCPToolReviewAuthority({ serverName: 'relay', config: deviceRelay, user })).toEqual(
      expect.any(String),
    );
  });
});
