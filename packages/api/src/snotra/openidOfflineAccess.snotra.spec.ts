import { requestOfflineAccessConsent } from './openidOfflineAccess';

/**
 * Snotra : la connexion OpenID demande le consentement quand elle demande `offline_access` et que
 * LibreChat réutilise les jetons du fournisseur. Sans `prompt=consent`, Logto retire
 * `offline_access` de l'autorisation (OIDC Core § 11) : le jeton de rafraîchissement meurt alors
 * avec la session de Logto, et la session LibreChat avec lui.
 */

const PROD_SCOPE = 'openid profile email roles offline_access';

describe('requestOfflineAccessConsent', () => {
  it('asks for consent when the scope requests offline_access and tokens are reused', () => {
    const params = requestOfflineAccessConsent(new URLSearchParams({ state: 'login-state' }), {
      scope: PROD_SCOPE,
      reuse: true,
    });

    expect(params.get('prompt')).toBe('consent');
    expect(params.get('state')).toBe('login-state');
  });

  it('reads offline_access among scopes separated by any whitespace', () => {
    const params = requestOfflineAccessConsent(new URLSearchParams(), {
      scope: ' openid\tprofile  offline_access ',
      reuse: true,
    });

    expect(params.get('prompt')).toBe('consent');
  });

  it('adds nothing when the scope does not request offline_access', () => {
    const params = requestOfflineAccessConsent(new URLSearchParams(), {
      scope: 'openid profile email roles',
      reuse: true,
    });

    expect(params.has('prompt')).toBe(false);
  });

  it('does not take a longer scope name for offline_access', () => {
    const params = requestOfflineAccessConsent(new URLSearchParams(), {
      scope: 'openid offline_access_extra',
      reuse: true,
    });

    expect(params.has('prompt')).toBe(false);
  });

  it('adds nothing when LibreChat keeps its own session (tokens not reused)', () => {
    const params = requestOfflineAccessConsent(new URLSearchParams(), {
      scope: PROD_SCOPE,
      reuse: false,
    });

    expect(params.has('prompt')).toBe(false);
  });

  it('adds nothing without a scope', () => {
    const params = requestOfflineAccessConsent(new URLSearchParams(), {
      scope: undefined,
      reuse: true,
    });

    expect(params.has('prompt')).toBe(false);
  });

  it('reads the scope the request already carries before the configured one', () => {
    const narrowed = requestOfflineAccessConsent(new URLSearchParams({ scope: 'openid profile' }), {
      scope: PROD_SCOPE,
      reuse: true,
    });
    const widened = requestOfflineAccessConsent(
      new URLSearchParams({ scope: 'openid offline_access' }),
      { scope: 'openid profile', reuse: true },
    );

    expect(narrowed.has('prompt')).toBe(false);
    expect(widened.get('prompt')).toBe('consent');
  });

  it('keeps a prompt the request already carries', () => {
    const params = requestOfflineAccessConsent(new URLSearchParams({ prompt: 'login' }), {
      scope: PROD_SCOPE,
      reuse: true,
    });

    expect(params.get('prompt')).toBe('login');
  });
});
