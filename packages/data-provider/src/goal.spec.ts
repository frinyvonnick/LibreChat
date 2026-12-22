import {
  parseGoalCommand,
  formatGoalRelaunchInput,
  formatGoalSetInput,
  parseGoalRelaunchInput,
  GOAL_RELAUNCH_PREFIX,
} from './goal';

describe('parseGoalCommand', () => {
  it('reads a condition after /goal', () => {
    expect(parseGoalCommand('/goal all tests pass')).toEqual({
      kind: 'set',
      condition: 'all tests pass',
    });
    expect(parseGoalCommand('  /goal\n  fix the build\nthen push  ')).toEqual({
      kind: 'set',
      condition: 'fix the build\nthen push',
    });
  });

  it('reads /goal alone as a status request and /goal clear as a stop', () => {
    expect(parseGoalCommand('/goal')).toEqual({ kind: 'status' });
    expect(parseGoalCommand('/goal   ')).toEqual({ kind: 'status' });
    expect(parseGoalCommand('/goal clear')).toEqual({ kind: 'clear' });
    expect(parseGoalCommand('/goal CLEAR ')).toEqual({ kind: 'clear' });
  });

  it('leaves any other text alone', () => {
    for (const text of ['/goals are nice', 'my /goal is', 'goal: x', '', undefined, null, 42]) {
      expect(parseGoalCommand(text)).toBeNull();
    }
  });
});

describe('relaunch input', () => {
  it('names the relaunch, its budget and the reason, then restates the condition', () => {
    const input = formatGoalRelaunchInput({
      relaunch: 3,
      maxRelaunches: 50,
      reason: 'tests still fail',
      condition: 'all tests pass',
      maxTurnsWithoutTool: 3,
    });
    expect(input.startsWith(`${GOAL_RELAUNCH_PREFIX} — relaunch 3/50: tests still fail\n`)).toBe(
      true,
    );
    expect(input).toContain('all tests pass');
    expect(parseGoalRelaunchInput(input)).toEqual({
      relaunch: 3,
      maxRelaunches: 50,
      reason: 'tests still fail',
    });
  });

  it('keeps the reason on one line', () => {
    const input = formatGoalRelaunchInput({
      relaunch: 1,
      maxRelaunches: 2,
      reason: 'line one\nline two',
      condition: 'c',
      maxTurnsWithoutTool: 3,
    });
    expect(parseGoalRelaunchInput(input)?.reason).toBe('line one line two');
  });

  it('reads nothing from an ordinary message', () => {
    expect(parseGoalRelaunchInput('hello')).toBeNull();
    expect(
      parseGoalCommand(
        formatGoalRelaunchInput({
          relaunch: 1,
          maxRelaunches: 2,
          reason: 'r',
          condition: '/goal x',
          maxTurnsWithoutTool: 3,
        }),
      ),
    ).toBeNull();
  });
});

describe('what the agent is told about its goal', () => {
  const expectRules = (input: string) => {
    expect(input).toContain('évaluateur');
    expect(input).toContain('preuve');
    expect(input).toContain('ask_user_question');
    expect(input).toContain('3 tours de suite sans appeler d’outil');
    expect(input).not.toMatch(/Keep working/);
  };

  it('tells the agent, on the turn that sets the goal, how it will be judged, in French', () => {
    const input = formatGoalSetInput({ condition: 'all tests pass', maxTurnsWithoutTool: 3 });
    expect(input).toContain('all tests pass');
    expect(input).not.toContain('/goal all tests pass');
    expectRules(input);
    expect(parseGoalCommand(input)).toBeNull();
    expect(parseGoalRelaunchInput(input)).toBeNull();
  });

  it('repeats the rules in each relaunch, under the line the client shows', () => {
    const input = formatGoalRelaunchInput({
      relaunch: 1,
      maxRelaunches: 50,
      reason: 'deux tests échouent',
      condition: 'all tests pass',
      maxTurnsWithoutTool: 3,
    });
    expect(input).toContain('Continue vers l’objectif : all tests pass');
    expectRules(input);
    expect(parseGoalRelaunchInput(input)?.reason).toBe('deux tests échouent');
  });
});
