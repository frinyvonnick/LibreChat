import { randomUUID } from 'crypto';
import { isCodeApiJwtAuthEnabled, signWithCodeApiKey } from '~/auth/codeapi';

/**
 * Snotra, devices per account: each person connects their own machines to the Snotra relays with
 * their Logto account, and a relay reaches only the machines of the calling account. The relay
 * takes the account from a token LibreChat signs, never from a plain header.
 *
 * The account token is signed with the Code API key; it binds the LibreChat user (`sub`) and their
 * Logto account (`logto_subject`) to the relays' audience, distinct from the Code API's, for at
 * most the Code API lifetime. It is `{{LIBRECHAT_ACCOUNT_TOKEN}}` in a yaml MCP server's headers,
 * and `x-code-owner-token` on a code relay status request.
 */

/** The audience of the account token, shared by both relays and distinct from `codeapi`. */
const DEFAULT_RELAY_ACCOUNT_AUDIENCE = 'snotra-relay-account';
/** The shape of a Logto subject; mirrors `isLogtoSubject` in the code relay. */
const LOGTO_SUBJECT_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
/** The relay account token placeholder, resolved for MCP servers of the yaml only. */
export const ACCOUNT_TOKEN_PLACEHOLDER = '{{LIBRECHAT_ACCOUNT_TOKEN}}';
/** The name a pilot panel gives its machine; mirrors the relay's device name pattern. */
export const DEVICE_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/;

type AccountUser = { id?: unknown; openidId?: unknown } | undefined;

/**
 * The account token of a user. A user without a well-formed Logto account gets a named refusal,
 * never a token for a shared or empty account.
 */
export function mintRelayAccountToken(user: AccountUser): string {
  const logtoSubject = user?.openidId;
  if (typeof logtoSubject !== 'string' || !LOGTO_SUBJECT_PATTERN.test(logtoSubject)) {
    throw new Error('Relay account token refused: this user has no Logto account');
  }
  const userId = user?.id;
  if (typeof userId !== 'string' || userId.trim() === '') {
    throw new Error('Relay account token refused: the user has no canonical id');
  }
  return signWithCodeApiKey(({ issuer, ttlSeconds }) => {
    const now = Math.floor(Date.now() / 1000);
    return {
      iss: issuer,
      aud: process.env.RELAY_ACCOUNT_JWT_AUDIENCE || DEFAULT_RELAY_ACCOUNT_AUDIENCE,
      sub: userId,
      iat: now,
      nbf: now,
      exp: now + ttlSeconds,
      jti: randomUUID(),
      logto_subject: logtoSubject,
    };
  });
}

/**
 * The MCP resolution of a value once the user is known: an unfilled user placeholder is stripped
 * rather than sent as its literal template (a relay trusting `{{LIBRECHAT_USER_OPENIDID}}` would
 * pool every local account), and, in a request header only, the account token is signed for this
 * user. A url lands in access logs, args in the process list, env, oauth and oauth_headers reach
 * other parties: there the account token placeholder stays literal.
 */
export function resolveMcpUserValue(
  value: string,
  user: AccountUser,
  userFields: readonly string[],
  signAccountToken: boolean,
): string {
  const userPlaceholders = new RegExp(
    `\\{\\{LIBRECHAT_USER_(?:${userFields.map((field) => field.toUpperCase()).join('|')})\\}\\}`,
    'g',
  );
  const stripped = value.replace(userPlaceholders, '');
  return signAccountToken && stripped.includes(ACCOUNT_TOKEN_PLACEHOLDER)
    ? stripped.split(ACCOUNT_TOKEN_PLACEHOLDER).join(mintRelayAccountToken(user))
    : stripped;
}

/**
 * The account of a code relay status request: the Logto account as the status cache key, and the
 * signed account token that names it to the relay. Nothing for a user without a Logto account.
 * When no token can be signed (Code API signing off, malformed account, no canonical id), the
 * request leaves without one, as before this patch: a status probe never fails for it, and the
 * relay decides what an unsigned request may see.
 */
export function codeOwnerOf(user: unknown): { ownerSubject?: string; ownerToken?: string } {
  const field = (name: string): unknown =>
    user != null && typeof user === 'object' ? Reflect.get(user, name) : undefined;
  const openidId = field('openidId');
  if (typeof openidId !== 'string' || openidId === '') return {};
  const id = field('id');
  const signable =
    isCodeApiJwtAuthEnabled() &&
    LOGTO_SUBJECT_PATTERN.test(openidId) &&
    typeof id === 'string' &&
    id.trim() !== '';
  if (!signable) return { ownerSubject: openidId };
  return { ownerSubject: openidId, ownerToken: mintRelayAccountToken({ id, openidId }) };
}

/** The machine a turn names, kept only in the relay's device name shape. */
export function deviceNameOf(value: unknown): string | undefined {
  return typeof value === 'string' && DEVICE_NAME_PATTERN.test(value) ? value : undefined;
}
