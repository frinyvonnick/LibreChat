import { logger } from '@librechat/data-schemas';
import type { IToken, IUser, TokenMethods } from '@librechat/data-schemas';
import type { LCAvailableTools, ParsedServerConfig } from '~/mcp/types';
import {
  deferSignInWithoutStoredTokens,
  hasStoredMCPOAuthTokens,
  skipOAuthDiscoveryWithoutStoredTokens,
} from './stored';

const findTokenReturning = (stored: Record<string, Partial<IToken>>) =>
  jest.fn<ReturnType<TokenMethods['findToken']>, Parameters<TokenMethods['findToken']>>(
    async ({ type }) => (type && stored[type] ? (stored[type] as IToken) : null),
  );

describe('hasStoredMCPOAuthTokens', () => {
  const userId = 'user-1';
  const serverName = 'canvas-drop';

  it('reports no tokens when neither an access nor a refresh token is stored', async () => {
    const findToken = findTokenReturning({});

    await expect(hasStoredMCPOAuthTokens({ userId, serverName, findToken })).resolves.toBe(false);
    expect(findToken).toHaveBeenCalledWith({
      userId,
      type: 'mcp_oauth',
      identifier: 'mcp:canvas-drop',
    });
    expect(findToken).toHaveBeenCalledWith({
      userId,
      type: 'mcp_oauth_refresh',
      identifier: 'mcp:canvas-drop:refresh',
    });
  });

  it('reports tokens when an access token is stored, even an expired one', async () => {
    const findToken = findTokenReturning({ mcp_oauth: { expiresAt: new Date(0) } });

    await expect(hasStoredMCPOAuthTokens({ userId, serverName, findToken })).resolves.toBe(true);
  });

  it('reports tokens when only a refresh token is stored', async () => {
    const findToken = findTokenReturning({ mcp_oauth_refresh: { token: 'stored' } });

    await expect(hasStoredMCPOAuthTokens({ userId, serverName, findToken })).resolves.toBe(true);
  });
});

describe('deferSignInWithoutStoredTokens', () => {
  const userId = 'user-1';
  const serverName = 'canvas-drop';
  const oauthConfig = { requiresOAuth: true } as ParsedServerConfig;
  const catalog = { 'list_canvases_mcp_canvas-drop': {} } as unknown as LCAvailableTools;

  const noTokens = () =>
    jest.fn<ReturnType<TokenMethods['findToken']>, Parameters<TokenMethods['findToken']>>(
      async () => null,
    );
  const deferralReturning = (tools: LCAvailableTools | null, onCall: string[] = []) => ({
    deferSignIn: jest.fn(() => tools),
    signInOnCall: new Set(onCall),
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('settles with the declared catalog when no token is stored', async () => {
    const oauthDeferral = deferralReturning(catalog);

    await expect(
      deferSignInWithoutStoredTokens({
        userId,
        serverName,
        serverConfig: oauthConfig,
        oauthDeferral,
        findToken: noTokens(),
      }),
    ).resolves.toEqual({ settled: true, tools: catalog });
    expect(oauthDeferral.deferSignIn).toHaveBeenCalledWith(serverName, oauthConfig);
  });

  it('settles without tools when the sign-in tool takes over at the first call', async () => {
    await expect(
      deferSignInWithoutStoredTokens({
        userId,
        serverName,
        serverConfig: oauthConfig,
        oauthDeferral: deferralReturning(null, [serverName]),
        findToken: noTokens(),
      }),
    ).resolves.toEqual({ settled: true, tools: null });
  });

  it('leaves the connection to the caller when the server keeps the default prompt', async () => {
    await expect(
      deferSignInWithoutStoredTokens({
        userId,
        serverName,
        serverConfig: oauthConfig,
        oauthDeferral: deferralReturning(null),
        findToken: noTokens(),
      }),
    ).resolves.toEqual({ settled: false, tools: null });
  });

  it('leaves the connection to the caller when a token is stored', async () => {
    const oauthDeferral = deferralReturning(catalog);

    await expect(
      deferSignInWithoutStoredTokens({
        userId,
        serverName,
        serverConfig: oauthConfig,
        oauthDeferral,
        findToken: findTokenReturning({ mcp_oauth: { expiresAt: new Date(0) } }),
      }),
    ).resolves.toEqual({ settled: false, tools: null });
    expect(oauthDeferral.deferSignIn).not.toHaveBeenCalled();
  });

  it('does not look up tokens for a server without OAuth', async () => {
    const findToken = noTokens();

    await expect(
      deferSignInWithoutStoredTokens({
        userId,
        serverName,
        serverConfig: { requiresOAuth: false } as ParsedServerConfig,
        oauthDeferral: deferralReturning(catalog),
        findToken,
      }),
    ).resolves.toEqual({ settled: false, tools: null });
    expect(findToken).not.toHaveBeenCalled();
  });

  it('falls back to connecting, with a warning, when the token lookup fails', async () => {
    const warn = jest.spyOn(logger, 'warn').mockImplementation(() => logger);
    const findToken = jest.fn<
      ReturnType<TokenMethods['findToken']>,
      Parameters<TokenMethods['findToken']>
    >(async () => {
      throw new Error('database down');
    });

    await expect(
      deferSignInWithoutStoredTokens({
        userId,
        serverName,
        serverConfig: oauthConfig,
        oauthDeferral: deferralReturning(catalog),
        findToken,
      }),
    ).resolves.toEqual({ settled: false, tools: null });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining(serverName), expect.any(Error));
  });
});

describe('skipOAuthDiscoveryWithoutStoredTokens', () => {
  const user = { id: 'user-1' } as IUser;
  const serverName = 'canvas-drop';
  const onUseConfig = {
    type: 'streamable-http',
    url: 'https://mcp.example.com/mcp',
    requiresOAuth: true,
    oauthPrompt: 'on_use',
    oauthToolCatalog: [{ name: 'list_canvases', description: 'List canvases' }],
  } as unknown as ParsedServerConfig;
  const noTokens = () =>
    jest.fn<ReturnType<TokenMethods['findToken']>, Parameters<TokenMethods['findToken']>>(
      async () => null,
    );
  const skip = (serverConfig: ParsedServerConfig, findToken: TokenMethods['findToken']) =>
    skipOAuthDiscoveryWithoutStoredTokens({
      user,
      serverName,
      configServers: { [serverName]: serverConfig },
      findToken,
    });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('answers sign-in required, without connecting, for an on_use server and no stored token', async () => {
    await expect(skip(onUseConfig, noTokens())).resolves.toEqual({
      tools: null,
      oauthRequired: true,
      oauthUrl: null,
      authenticationKind: 'oauth',
    });
  });

  it('leaves discovery to the caller when a token is stored, even an expired one', async () => {
    await expect(
      skip(onUseConfig, findTokenReturning({ mcp_oauth: { expiresAt: new Date(0) } })),
    ).resolves.toBeNull();
  });

  it.each([
    ['keeps the default prompt', { oauthPrompt: undefined }],
    ['signs in on behalf of the user', { obo: { scopes: ['openid'] } }],
    ['needs no OAuth', { requiresOAuth: false }],
  ])('leaves discovery to the caller for a server that %s', async (_label, override) => {
    const findToken = noTokens();

    await expect(
      skip({ ...onUseConfig, ...override } as ParsedServerConfig, findToken),
    ).resolves.toBeNull();
    expect(findToken).not.toHaveBeenCalled();
  });

  it('leaves discovery to the caller, with a warning, when the token lookup fails', async () => {
    const warn = jest.spyOn(logger, 'warn').mockImplementation(() => logger);
    const findToken = jest.fn<
      ReturnType<TokenMethods['findToken']>,
      Parameters<TokenMethods['findToken']>
    >(async () => {
      throw new Error('database down');
    });

    await expect(skip(onUseConfig, findToken)).resolves.toBeNull();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining(serverName), expect.any(Error));
  });

  it('leaves discovery to the caller without a user or a configuration', async () => {
    const findToken = noTokens();

    await expect(
      skipOAuthDiscoveryWithoutStoredTokens({ serverName, configServers: {}, findToken }),
    ).resolves.toBeNull();
    expect(findToken).not.toHaveBeenCalled();
  });
});
