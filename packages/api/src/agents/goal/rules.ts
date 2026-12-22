import type {
  ConversationGoalStatus,
  ConversationGoalVerdict,
  IConversationGoal,
} from '@librechat/data-schemas';

/** How the turn the goal just watched ended. */
export type GoalTurnOutcome = 'completed' | 'step_limit' | 'aborted' | 'error';

export const ASK_USER_QUESTION_TOOL = 'ask_user_question';

export interface GoalTurnFacts {
  usedTool: boolean;
  askedHuman: boolean;
}

export type GoalRuleState = Pick<
  IConversationGoal,
  'startedAt' | 'relaunches' | 'turnsWithoutTool' | 'budget'
>;

export type GoalRuleDecision =
  | {
      decided: true;
      status: ConversationGoalStatus;
      verdict: ConversationGoalVerdict;
      reason: string;
      turnsWithoutTool: number;
    }
  | { decided: false; turnsWithoutTool: number };

function toolName(part: unknown): string | undefined {
  if (part == null || typeof part !== 'object') {
    return;
  }
  const { type, tool_call: call } = part as { type?: unknown; tool_call?: { name?: unknown } };
  if (type !== 'tool_call') {
    return;
  }
  return typeof call?.name === 'string' ? call.name : '';
}

/** Reads the reply's content parts: did it call a tool, did it ask the person something. */
export function readGoalTurnFacts(content: unknown): GoalTurnFacts {
  const names = (Array.isArray(content) ? content : [])
    .map(toolName)
    .filter((name): name is string => name != null);
  return {
    usedTool: names.length > 0,
    askedHuman: names.includes(ASK_USER_QUESTION_TOOL),
  };
}

const decided = (
  status: ConversationGoalStatus,
  verdict: ConversationGoalVerdict,
  reason: string,
  turnsWithoutTool: number,
): GoalRuleDecision => ({ decided: true, status, verdict, reason, turnsWithoutTool });

/**
 * The decisions that need no model, in order: a stopped or failed turn, the
 * budget, a question to the person, too many turns without a tool. Anything
 * else goes to the evaluator.
 */
export function decideGoalByRules(
  goal: GoalRuleState,
  turn: GoalTurnFacts & { outcome: GoalTurnOutcome },
  now: number,
): GoalRuleDecision {
  const turnsWithoutTool = turn.usedTool ? 0 : goal.turnsWithoutTool + 1;
  if (turn.outcome === 'aborted') {
    return decided('paused', 'paused', 'The turn was stopped.', turnsWithoutTool);
  }
  if (turn.outcome === 'error') {
    return decided('paused', 'paused', 'The turn ended in an error.', turnsWithoutTool);
  }
  if (goal.relaunches >= goal.budget.maxRelaunches) {
    return decided(
      'budget_exhausted',
      'budget_exhausted',
      `All ${goal.budget.maxRelaunches} relaunches are used.`,
      turnsWithoutTool,
    );
  }
  if (now - new Date(goal.startedAt).getTime() >= goal.budget.maxDurationMs) {
    return decided(
      'budget_exhausted',
      'budget_exhausted',
      'The time allowed for the goal is over.',
      turnsWithoutTool,
    );
  }
  if (turn.askedHuman) {
    return decided(
      'waiting_for_human',
      'waiting_for_human',
      'The agent asked a question.',
      turnsWithoutTool,
    );
  }
  if (turnsWithoutTool >= goal.budget.maxTurnsWithoutTool) {
    return decided(
      'paused',
      'paused',
      `${turnsWithoutTool} turns in a row called no tool.`,
      turnsWithoutTool,
    );
  }
  return { decided: false, turnsWithoutTool };
}
