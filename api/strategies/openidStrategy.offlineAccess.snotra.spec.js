/**
 * Fork (snotra) openid-offline-access-consent : la connexion qui part vers le fournisseur OpenID
 * porte `prompt=consent` quand `OPENID_SCOPE` demande `offline_access` et que LibreChat
 * réutilise les jetons du fournisseur. Sans lui, Logto retire `offline_access` de l'autorisation
 * et le jeton de rafraîchissement meurt avec la session de Logto.
 */
jest.mock('openid-client', () => ({
  discovery: jest.fn().mockResolvedValue({
    issuer: 'https://issuer.example.com',
    serverMetadata: () => ({ issuer: 'https://issuer.example.com', supportsPKCE: () => true }),
  }),
  customFetch: Symbol('customFetch'),
}));
jest.mock('openid-client/passport', () => {
  const Strategy = jest.fn(function (options, verify) {
    this.options = options;
    this.verify = verify;
    this._config = options.config;
  });
  /** Comme openid-client (build/passport.js) : `scope` et `prompt` des options passent dans la demande. */
  Strategy.prototype.authorizationRequestParams = jest.fn((_req, options) => {
    const params = new URLSearchParams();
    if (options?.scope) params.set('scope', options.scope);
    if (options?.prompt) params.set('prompt', options.prompt);
    return params;
  });
  return { Strategy };
});
jest.mock('passport', () => {
  const strategies = {};
  return {
    use: jest.fn((name, strategy) => {
      strategies[name] = strategy;
    }),
    __getStrategy: (name) => strategies[name],
  };
});
jest.mock('@librechat/data-schemas', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), debug: jest.fn(), error: jest.fn() },
  tenantStorage: { run: jest.fn((_context, fn) => fn()) },
  hashToken: jest.fn(),
}));
jest.mock('~/models', () => ({}));
jest.mock('~/server/services/Config', () => ({ getAppConfig: jest.fn() }));
jest.mock('~/server/services/Files/strategies', () => ({ getStrategyFunctions: jest.fn() }));
jest.mock('~/server/services/Files/images/avatar', () => ({ resizeAvatar: jest.fn() }));
jest.mock('~/cache/getLogStores', () => jest.fn(() => ({ get: jest.fn(), set: jest.fn() })));

const passport = require('passport');
const { setupOpenId } = require('./openidStrategy');

const signInParams = (options = {}) =>
  passport
    .__getStrategy('openid')
    .authorizationRequestParams({}, { state: 'login-state', ...options });

describe('openid sign-in asks for consent with offline_access (fork snotra)', () => {
  beforeEach(async () => {
    process.env.OPENID_ISSUER = 'https://issuer.example.com';
    process.env.OPENID_CLIENT_ID = 'client-id';
    process.env.OPENID_CLIENT_SECRET = 'client-secret';
    process.env.DOMAIN_SERVER = 'https://chat.example.com';
    process.env.OPENID_CALLBACK_URL = '/oauth/openid/callback';
    delete process.env.OPENID_AUDIENCE;
    await setupOpenId();
  });

  afterEach(() => {
    delete process.env.OPENID_SCOPE;
    delete process.env.OPENID_REUSE_TOKENS;
  });

  it('sends prompt=consent when the scope requests offline_access and tokens are reused', () => {
    process.env.OPENID_SCOPE = 'openid profile email roles offline_access';
    process.env.OPENID_REUSE_TOKENS = 'true';

    const params = signInParams();

    expect(params.get('prompt')).toBe('consent');
    expect(params.get('state')).toBe('login-state');
  });

  it('sends no prompt when the scope does not request offline_access', () => {
    process.env.OPENID_SCOPE = 'openid profile email roles';
    process.env.OPENID_REUSE_TOKENS = 'true';

    expect(signInParams().has('prompt')).toBe(false);
  });

  it('keeps a prompt the sign-in already carries', () => {
    process.env.OPENID_SCOPE = 'openid profile email roles offline_access';
    process.env.OPENID_REUSE_TOKENS = 'true';

    expect(signInParams({ prompt: 'login' }).get('prompt')).toBe('login');
  });

  it('reads the scope the sign-in actually sends, before OPENID_SCOPE', () => {
    process.env.OPENID_SCOPE = 'openid profile email roles offline_access';
    process.env.OPENID_REUSE_TOKENS = 'true';

    expect(signInParams({ scope: 'openid profile' }).has('prompt')).toBe(false);
    expect(signInParams({ scope: 'openid offline_access' }).get('prompt')).toBe('consent');
  });

  it('asks for consent on the admin sign-in too, which shares the same provider', () => {
    process.env.OPENID_SCOPE = 'openid profile email roles offline_access';
    process.env.OPENID_REUSE_TOKENS = 'true';

    const params = passport
      .__getStrategy('openidAdmin')
      .authorizationRequestParams({}, { state: 'admin-state' });

    expect(params.get('prompt')).toBe('consent');
  });

  it('sends no prompt when LibreChat keeps its own session', () => {
    process.env.OPENID_SCOPE = 'openid profile email roles offline_access';

    expect(signInParams().has('prompt')).toBe(false);
  });
});
