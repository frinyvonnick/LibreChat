import { fileConfig, inferMimeType } from '../file-config';

/**
 * Fork (snotra): the upload refused in our projects on 15/12, « Unsupported file type:
 * application/octet-stream » for a `.lua`, is held by upstream's octet-stream fallback (#19447).
 */
describe('a .lua file the browser types as application/octet-stream (fork snotra)', () => {
  it('is typed text/plain and accepted', () => {
    const inferred = inferMimeType('plugin.lua', 'application/octet-stream');

    expect(inferred).toBe('text/plain');
    expect(fileConfig.checkType(inferred)).toBe(true);
  });

  it('keeps refusing an unknown extension', () => {
    const inferred = inferMimeType('unknown.xyz', 'application/octet-stream');

    expect(inferred).toBe('application/octet-stream');
    expect(fileConfig.checkType(inferred)).toBe(false);
  });
});
