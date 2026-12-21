import type { GoalRuleState } from './rules';
import { decideGoalByRules, readGoalTurnFacts } from './rules';

const goal = (overrides: Partial<GoalRuleState> = {}): GoalRuleState => ({
  startedAt: new Date('2026-12-21T10:00:00Z'),
  relaunches: 0,
  turnsWithoutTool: 0,
  budget: { maxRelaunches: 10, maxDurationMs: 3_600_000, maxTurnsWithoutTool: 2 },
  ...overrides,
});
const now = new Date('2026-12-21T10:30:00Z').getTime();
const toolCall = (name: string) => ({ type: 'tool_call', tool_call: { name, args: '{}' } });

describe('readGoalTurnFacts', () => {
  it('sees a tool call and a question put by ask_user_question', () => {
    expect(readGoalTurnFacts([{ type: 'text', text: 'hi' }])).toEqual({
      usedTool: false,
      askedHuman: false,
    });
    expect(readGoalTurnFacts([toolCall('bash')])).toEqual({ usedTool: true, askedHuman: false });
    expect(readGoalTurnFacts([toolCall('bash'), toolCall('ask_user_question')])).toEqual({
      usedTool: true,
      askedHuman: true,
    });
    expect(readGoalTurnFacts(undefined)).toEqual({ usedTool: false, askedHuman: false });
  });
});

describe('decideGoalByRules', () => {
  const facts = { usedTool: true, askedHuman: false };

  it('pauses a turn the person stopped, then one that failed', () => {
    expect(decideGoalByRules(goal(), { ...facts, outcome: 'aborted' }, now)).toMatchObject({
      decided: true,
      status: 'paused',
      verdict: 'paused',
    });
    expect(decideGoalByRules(goal(), { ...facts, outcome: 'error' }, now)).toMatchObject({
      decided: true,
      status: 'paused',
    });
  });

  it('ends the goal when the relaunches or the time run out', () => {
    expect(
      decideGoalByRules(goal({ relaunches: 10 }), { ...facts, outcome: 'completed' }, now),
    ).toMatchObject({ decided: true, status: 'budget_exhausted', verdict: 'budget_exhausted' });
    expect(
      decideGoalByRules(
        goal({ startedAt: new Date(now - 3_600_000) }),
        { ...facts, outcome: 'step_limit' },
        now,
      ),
    ).toMatchObject({ decided: true, status: 'budget_exhausted' });
  });

  it('waits for the person when the turn asked a question', () => {
    expect(
      decideGoalByRules(goal(), { usedTool: true, askedHuman: true, outcome: 'completed' }, now),
    ).toMatchObject({ decided: true, status: 'waiting_for_human', verdict: 'waiting_for_human' });
  });

  it('counts turns without a tool and pauses at the limit', () => {
    const quiet = { usedTool: false, askedHuman: false, outcome: 'completed' as const };
    expect(decideGoalByRules(goal(), quiet, now)).toEqual({
      decided: false,
      turnsWithoutTool: 1,
    });
    expect(decideGoalByRules(goal({ turnsWithoutTool: 1 }), quiet, now)).toMatchObject({
      decided: true,
      status: 'paused',
      turnsWithoutTool: 2,
    });
    expect(
      decideGoalByRules(goal({ turnsWithoutTool: 1 }), { ...facts, outcome: 'completed' }, now),
    ).toEqual({ decided: false, turnsWithoutTool: 0 });
  });

  it('leaves a turn that reached its step limit to the evaluator', () => {
    expect(decideGoalByRules(goal(), { ...facts, outcome: 'step_limit' }, now)).toEqual({
      decided: false,
      turnsWithoutTool: 0,
    });
  });
});
