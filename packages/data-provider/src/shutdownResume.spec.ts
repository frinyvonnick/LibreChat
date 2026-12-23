import {
  DEFAULT_SHUTDOWN_RESUME_MAX_AGE_MS,
  DEFAULT_SHUTDOWN_RESUME_MAX_CONSECUTIVE,
  SHUTDOWN_INTERRUPTED_TOOL_OUTPUT,
  SHUTDOWN_RESUME_INPUT,
  isShutdownResumeInput,
} from './shutdownResume';
import { configSchema } from './config';

const parseAgents = (agents: Record<string, unknown>) =>
  configSchema.safeParse({ version: '1.0', endpoints: { agents } });

describe('shutdown resume message', () => {
  it('is the exact sentence asked for, byte for byte', () => {
    expect(SHUTDOWN_RESUME_INPUT).toBe(
      'Il y a eu une coupure pour cause de mise à jour. Reprends là où tu en étais.',
    );
  });

  it('is recognized by exact equality only', () => {
    expect(isShutdownResumeInput(SHUTDOWN_RESUME_INPUT)).toBe(true);
    for (const text of [
      `${SHUTDOWN_RESUME_INPUT} `,
      ` ${SHUTDOWN_RESUME_INPUT}`,
      `${SHUTDOWN_RESUME_INPUT}\nEt aussi…`,
      'Il y a eu une coupure pour cause de mise à jour.',
      '',
      undefined,
      null,
      42,
    ]) {
      expect(isShutdownResumeInput(text)).toBe(false);
    }
  });

  it('tells the model, in English, that a cut tool may or may not have run and was not approved', () => {
    expect(SHUTDOWN_INTERRUPTED_TOOL_OUTPUT).toMatch(/restart/i);
    expect(SHUTDOWN_INTERRUPTED_TOOL_OUTPUT).toMatch(/may or may not have run/i);
    expect(SHUTDOWN_INTERRUPTED_TOOL_OUTPUT).toMatch(/approval was not given/i);
  });
});

describe('agent shutdownResume config', () => {
  it('stays absent when the yaml has no block', () => {
    const parsed = parseAgents({});
    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.endpoints?.agents?.shutdownResume).toBeUndefined();
  });

  it('fills its defaults when the block is set', () => {
    const parsed = parseAgents({ shutdownResume: {} });
    expect(parsed.success && parsed.data.endpoints?.agents?.shutdownResume).toEqual({
      enabled: true,
      maxAgeMs: DEFAULT_SHUTDOWN_RESUME_MAX_AGE_MS,
      maxConsecutive: DEFAULT_SHUTDOWN_RESUME_MAX_CONSECUTIVE,
    });
    expect(DEFAULT_SHUTDOWN_RESUME_MAX_AGE_MS).toBe(1_800_000);
    expect(DEFAULT_SHUTDOWN_RESUME_MAX_CONSECUTIVE).toBe(1);
  });

  it('keeps the values written', () => {
    const parsed = parseAgents({
      shutdownResume: { enabled: false, maxAgeMs: 600_000, maxConsecutive: 2 },
    });
    expect(parsed.success && parsed.data.endpoints?.agents?.shutdownResume).toEqual({
      enabled: false,
      maxAgeMs: 600_000,
      maxConsecutive: 2,
    });
  });

  it('refuses an invalid value instead of falling back to a default', () => {
    for (const shutdownResume of [
      { enabled: 'yes' },
      { maxAgeMs: 0 },
      { maxAgeMs: 59_999 },
      { maxAgeMs: 1.5e6 + 0.5 },
      { maxAgeMs: '1800000' },
      { maxConsecutive: 0 },
      { maxConsecutive: 1.5 },
      { maxConsecutive: 11 },
    ]) {
      expect(parseAgents({ shutdownResume }).success).toBe(false);
    }
  });
});
