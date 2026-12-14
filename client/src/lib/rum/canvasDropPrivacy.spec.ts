import { isCredentialRequest } from './privacy';

/** Fork (snotra) L1: the embed link carries a single-use token, so RUM never records it. */
it.each(['/api/canvas-drop/embed-link', '/app/api/canvas-drop/embed-link/'])(
  'treats %s as a credential route',
  (url) => {
    expect(isCredentialRequest({ 'http.url': url })).toBe(true);
  },
);
