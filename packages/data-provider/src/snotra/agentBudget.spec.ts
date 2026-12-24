import { snotraConfigSchema } from './config';

describe('snotra.agentBudget', () => {
  it('accepts the final answer switch and a subagent time limit in seconds', () => {
    const parsed = snotraConfigSchema.parse({
      agentBudget: { finalAnswerAtLimit: true, subagentTimeLimitSeconds: 600 },
    });
    expect(parsed.agentBudget).toEqual({ finalAnswerAtLimit: true, subagentTimeLimitSeconds: 600 });
  });

  it.each([0, -5, 1.5, Number.NaN, 86_401])('refuses a subagent time limit of %p', (seconds) => {
    expect(
      snotraConfigSchema.safeParse({ agentBudget: { subagentTimeLimitSeconds: seconds } }).success,
    ).toBe(false);
  });

  it('refuses a misspelled key', () => {
    expect(
      snotraConfigSchema.safeParse({ agentBudget: { finalAnswerAtLimits: true } }).success,
    ).toBe(false);
  });
});
