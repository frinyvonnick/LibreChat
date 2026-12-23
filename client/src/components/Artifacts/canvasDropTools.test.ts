import { readPageBaseHost, readPageUrl } from './canvasDropTools';

/** Fork (snotra): which reply links point at a canvas-drop page. */
describe('readPageUrl', () => {
  it('accepts a page on the default host, and on the host it is given', () => {
    expect(readPageUrl('https://the-infusion.yvonnickfrin.page/')).toBe(
      'https://the-infusion.yvonnickfrin.page/',
    );
    expect(readPageUrl('https://ma-page.cd.localhost/a?b=1', 'cd.localhost')).toBe(
      'https://ma-page.cd.localhost/a?b=1',
    );
  });

  it.each([
    'https://example.com/',
    'http://the-infusion.yvonnickfrin.page/',
    'https://the-infusion.yvonnickfrin.page:8443/',
    'https://yvonnickfrin.page/',
    'https://a.the-infusion.yvonnickfrin.page/',
    'https://user:pass@the-infusion.yvonnickfrin.page/',
    'not a url',
    42,
  ])('refuses %p', (href) => {
    expect(readPageUrl(href)).toBeNull();
  });

  it('keeps to the host it is given', () => {
    expect(readPageUrl('https://ma-page.cd.localhost/', 'yvonnickfrin.page')).toBeNull();
  });
});

describe('readPageBaseHost', () => {
  it.each(['yvonnickfrin.page', 'cd.localhost', 'a-b.example.com'])(
    'takes %s as a host',
    (host) => {
      expect(readPageBaseHost(host)).toBe(host);
    },
  );

  it.each([
    ['a single label, which would take every site under it', 'page'],
    ['localhost', 'localhost'],
    ['an empty label', 'a..page'],
    ['a port', 'cd.localhost:8443'],
    ['a path', 'cd.localhost/x'],
    ['upper case', 'Cd.Localhost'],
    ['a number', 42],
    ['nothing', undefined],
  ])('refuses %s as a host', (_label, host) => {
    expect(readPageBaseHost(host)).toBeNull();
  });
});
