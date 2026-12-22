import { snotraConfigSchema } from './config';
import { configSchema } from '../config';

/** The fork's own settings live under one `snotra:` key of librechat.yaml, outside upstream's keys. */
describe('snotra key of librechat.yaml', () => {
  const base = { version: '1.3.19' };

  it('keeps the snotra key when the config is parsed', () => {
    const parsed = configSchema.parse({ ...base, snotra: {} });
    expect(parsed.snotra).toEqual({});
  });

  it('leaves the snotra key out when librechat.yaml has none', () => {
    expect(configSchema.parse(base).snotra).toBeUndefined();
  });

  it('refuses a key it does not know, so a typo never passes silently', () => {
    const result = snotraConfigSchema.safeParse({ unknownSetting: true });
    expect(result.success).toBe(false);
  });
});
