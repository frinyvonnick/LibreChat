import { isCredentialRequest, sanitizeSpanAttributes } from './privacy';

/** Fork (snotra) L1: the embed link carries a single-use token, so RUM never records it. */
it.each(['/api/canvas-drop/embed-link', '/app/api/canvas-drop/embed-link/'])(
  'treats %s as a credential route',
  (url) => {
    expect(isCredentialRequest({ 'http.url': url })).toBe(true);
  },
);

it('exports the embed-link span without its request and response bodies', () => {
  const token = 'cdl1.synthetic-embed-token';
  const span = {
    'http.url': 'https://librechat.example/api/canvas-drop/embed-link',
    'http.method': 'POST',
    'http.status_code': 200,
    'http.request.body': '{"canvasId":"ma-page"}',
    'http.response.body': `{"embedUrl":"https://ma-page.yvonnickfrin.page/?t=${token}"}`,
  };

  expect(sanitizeSpanAttributes(span)).toEqual({
    'http.url': 'https://librechat.example/api/canvas-drop/embed-link',
    'http.method': 'POST',
    'http.status_code': 200,
  });
});
