import {
  snotraConfigSchema,
  runFileReadLimitsSchema,
  RUN_FILE_READ_DEFAULT_MAX_BYTES,
  RUN_FILE_READ_DEFAULT_MAX_CELLS,
  RUN_FILE_READ_DEFAULT_MAX_LINES,
  RUN_FILE_READ_DEFAULT_MAX_OUTPUT_CHARS,
} from './config';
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

/** `read_run_file` caps (feature read-run-file), under `snotra.runFiles.readLimits`. */
describe('snotra.runFiles.readLimits', () => {
  it('gives every cap its named default', () => {
    const parsed = snotraConfigSchema.parse({ runFiles: { readLimits: {} } });
    expect(parsed.runFiles?.readLimits).toEqual({
      maxBytes: RUN_FILE_READ_DEFAULT_MAX_BYTES,
      maxCells: RUN_FILE_READ_DEFAULT_MAX_CELLS,
      maxLines: RUN_FILE_READ_DEFAULT_MAX_LINES,
      maxOutputChars: RUN_FILE_READ_DEFAULT_MAX_OUTPUT_CHARS,
    });
  });

  it('gives the same defaults when librechat.yaml sets nothing', () => {
    expect(runFileReadLimitsSchema.parse({})).toEqual({
      maxBytes: 15_728_640,
      maxCells: 500,
      maxLines: 400,
      maxOutputChars: 60_000,
    });
  });

  it('keeps a configured cap', () => {
    const parsed = snotraConfigSchema.parse({ runFiles: { readLimits: { maxLines: 50 } } });
    expect(parsed.runFiles?.readLimits?.maxLines).toBe(50);
  });

  it('refuses an answer cap too small to hold the envelope', () => {
    const result = snotraConfigSchema.safeParse({
      runFiles: { readLimits: { maxOutputChars: 999 } },
    });
    expect(result.success).toBe(false);
  });

  it('refuses a misspelled cap', () => {
    const result = snotraConfigSchema.safeParse({ runFiles: { readLimits: { maxLine: 50 } } });
    expect(result.success).toBe(false);
  });
});
