/**
 * Fork (snotra): what the sandbox proxy tells the proxies in front of it. Recipe of 27/12 in
 * production: Cloudflare injected its bot detection script into the sandbox, whose
 * `connect-src 'none'` then reported a CSP violation on every open.
 */
import { buildSandboxResponse } from '../sandbox';

describe('the sandbox proxy behind a proxy that rewrites pages (snotra)', () => {
  it('forbids any transformation, so no script is injected under its strict policy', () => {
    const { headers } = buildSandboxResponse({
      sandboxHtml: '<script>/*__CSP_APPLIED__*/ /*__VIEW_CSP__*/</script>',
      frameAncestors: 'https://host.example.com',
    });

    expect(String(headers['Cache-Control']).split(/,\s*/)).toEqual(
      expect.arrayContaining(['no-store', 'no-transform']),
    );
  });
});
