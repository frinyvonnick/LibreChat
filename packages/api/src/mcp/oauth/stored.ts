import { logger } from '@librechat/data-schemas';
import type { TokenMethods } from '@librechat/data-schemas';
import type { LCAvailableTools, ParsedServerConfig } from '~/mcp/types';
import { isOAuthServer } from '~/mcp/utils';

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
