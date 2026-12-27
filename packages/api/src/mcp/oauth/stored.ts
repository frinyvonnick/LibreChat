import { logger } from '@librechat/data-schemas';
import type { IUser, TokenMethods } from '@librechat/data-schemas';
import type { LCAvailableTools, ParsedServerConfig, ToolDiscoveryResult } from '~/mcp/types';
import { canDeferOAuthSignIn, isOAuthServer } from '~/mcp/utils';

/** The part of `MCPOAuthDeferral` (`~/mcp/defer`) this module uses, declared here: importing it
 *  would close an import cycle back to this folder's index (defer -> tools -> apps -> oauth). */
type OAuthDeferral = {
  deferSignIn: (serverName: string, serverConfig: ParsedServerConfig) => LCAvailableTools | null;
  signInOnCall: ReadonlySet<string>;
};

/**
 * Snotra: whether the user holds any stored OAuth token for an MCP server, an access token
 * (even expired) or a refresh token. Without one, a connection can only start an interactive
 * sign-in; a turn that leaves the sign-in to the first tool call has no reason to try it.
 */
export async function hasStoredMCPOAuthTokens({
  userId,
  serverName,
  findToken,
}: {
  userId: string;
  serverName: string;
  findToken: TokenMethods['findToken'];
}): Promise<boolean> {
  const identifier = `mcp:${serverName}`;
  const [accessToken, refreshToken] = await Promise.all([
    findToken({ userId, type: 'mcp_oauth', identifier }),
    findToken({ userId, type: 'mcp_oauth_refresh', identifier: `${identifier}:refresh` }),
  ]);
  return accessToken != null || refreshToken != null;
}

/**
 * Snotra: settles, before any connection, the sign-in of an OAuth server for which the user
 * holds no stored token. Connecting could only start a sign-in that an `on_use` server leaves
 * to its first tool call: settled here, the turn opens no flow and logs no error, every turn
 * (recette du 27/12). A server that keeps the default prompt, a stored token, or a failed
 * lookup leave the connection to the caller, as before.
 * Known limit: an `on_use` OAuth server that authenticates through something other than a
 * stored MCP token (an OpenID or OBO pass-through declared with `requiresOAuth`) would be
 * deferred too.
 */
export async function deferSignInWithoutStoredTokens({
  userId,
  serverName,
  serverConfig,
  oauthDeferral,
  findToken,
}: {
  userId: string;
  serverName: string;
  serverConfig: ParsedServerConfig;
  oauthDeferral: OAuthDeferral;
  findToken: TokenMethods['findToken'];
}): Promise<{ settled: boolean; tools: LCAvailableTools | null }> {
  const unsettled = { settled: false, tools: null };
  if (!isOAuthServer(serverConfig)) {
    return unsettled;
  }
  try {
    if (await hasStoredMCPOAuthTokens({ userId, serverName, findToken })) {
      return unsettled;
    }
  } catch (error) {
    logger.warn(
      `[MCP][${serverName}] Stored OAuth token lookup failed; connecting as before`,
      error,
    );
    return unsettled;
  }
  const tools = oauthDeferral.deferSignIn(serverName, serverConfig);
  if (tools != null || oauthDeferral.signInOnCall.has(serverName)) {
    return { settled: true, tools };
  }
  return unsettled;
}

/**
 * Snotra: answers the tool listing of an `on_use` server « sign-in required » without connecting,
 * for a user who holds no stored token. Discovery could only fail there, and logged « OAuth
 * handling failed » on every page load (recette du 27/12); the catalog reads the same result,
 * `reauth_required` without tools. A stored token, another server or a failed lookup leave
 * discovery to the caller, as before.
 * @returns the discovery result to use instead, or `null` to discover as before
 */
export async function skipOAuthDiscoveryWithoutStoredTokens({
  user,
  serverName,
  configServers,
  findToken,
}: {
  user?: IUser;
  serverName: string;
  configServers?: Record<string, ParsedServerConfig>;
  findToken: TokenMethods['findToken'];
}): Promise<ToolDiscoveryResult | null> {
  const serverConfig = configServers?.[serverName];
  const userId = user?.id;
  if (
    !userId ||
    !serverConfig ||
    !isOAuthServer(serverConfig) ||
    !canDeferOAuthSignIn(serverConfig)
  ) {
    return null;
  }
  try {
    if (await hasStoredMCPOAuthTokens({ userId, serverName, findToken })) {
      return null;
    }
  } catch (error) {
    logger.warn(
      `[MCP][${serverName}] Stored OAuth token lookup failed; discovering tools as before`,
      error,
    );
    return null;
  }
  return { tools: null, oauthRequired: true, oauthUrl: null, authenticationKind: 'oauth' };
}
