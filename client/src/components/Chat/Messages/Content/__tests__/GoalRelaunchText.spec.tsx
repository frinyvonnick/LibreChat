import { render, screen } from '@testing-library/react';
import { formatGoalRelaunchInput } from 'librechat-data-provider';
import GoalRelaunchText, { isGoalRelaunchText } from '../GoalRelaunchText';

jest.mock('~/hooks', () => ({
  useLocalize: () => (key: string, values?: Record<string, unknown>) =>
    values == null ? key : `${key}(${Object.values(values).join('|')})`,
}));

const relaunch = formatGoalRelaunchInput({
  relaunch: 3,
  maxRelaunches: 50,
  reason: 'two tests still fail',
  condition: 'all tests pass',
  maxTurnsWithoutTool: 3,
});

describe('GoalRelaunchText', () => {
  it('shows a relaunch message in the person’s language, without the instruction to the agent', () => {
    render(<GoalRelaunchText text={relaunch} />);

    expect(screen.getByText('com_ui_goal_relaunch(3|50|two tests still fail)')).toBeInTheDocument();
    expect(screen.queryByText(/Continue vers l’objectif/)).not.toBeInTheDocument();
  });

  it('tells a relaunch from an ordinary message', () => {
    expect(isGoalRelaunchText(relaunch)).toBe(true);
    expect(isGoalRelaunchText('/goal all tests pass')).toBe(false);
    expect(isGoalRelaunchText('↻ Goal is a nice word')).toBe(false);
  });
});
