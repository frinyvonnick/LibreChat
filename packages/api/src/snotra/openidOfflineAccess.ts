/**
 * Snotra: when LibreChat reuses the provider's tokens (`OPENID_REUSE_TOKENS`) and the sign-in
 * requests `offline_access`, the authorization request asks for consent. OIDC Core § 11 lets a
 * provider ignore `offline_access` without `prompt=consent`, and Logto does: the refresh token it
 * then issues ends with the Logto session, and the LibreChat session with it. With consent, the
 * refresh token follows the grant instead. Logto shows no consent screen to a first-party app.
 */
const OFFLINE_ACCESS_SCOPE = 'offline_access';
const CONSENT_PROMPT = 'consent';

export function requestOfflineAccessConsent(
  params: URLSearchParams,
  context: { scope: string | undefined; reuse: boolean },
): URLSearchParams {
  if (!context.reuse || params.has('prompt')) {
    return params;
  }
  /** A scope passed to `passport.authenticate` is already in `params` and wins in the URL. */
  const scopes = (params.get('scope') ?? context.scope ?? '').split(/\s+/);
  if (scopes.includes(OFFLINE_ACCESS_SCOPE)) {
    params.set('prompt', CONSENT_PROMPT);
  }
  return params;
}
