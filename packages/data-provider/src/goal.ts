/** `/goal <condition>` sets a goal, `/goal` alone reads it, `/goal clear` stops it. */
export type GoalCommand =
  | { kind: 'set'; condition: string }
  | { kind: 'status' }
  | { kind: 'clear' };

const GOAL_COMMAND = /^\s*\/goal(?:\s+([\s\S]*))?$/;

export function parseGoalCommand(text: unknown): GoalCommand | null {
  if (typeof text !== 'string') {
    return null;
  }
  const match = GOAL_COMMAND.exec(text);
  if (match == null) {
    return null;
  }
  const argument = (match[1] ?? '').trim();
  if (argument === '') {
    return { kind: 'status' };
  }
  if (argument.toLowerCase() === 'clear') {
    return { kind: 'clear' };
  }
  return { kind: 'set', condition: argument };
}

/** First line of every relaunch message; the client recognizes it to show the
 * relaunch in the person's language. */
export const GOAL_RELAUNCH_PREFIX = '↻ Goal';

const RELAUNCH_LINE = /^↻ Goal — relaunch (\d+)\/(\d+): (.*)$/;

export interface GoalRelaunchLine {
  relaunch: number;
  maxRelaunches: number;
  reason: string;
}

export function formatGoalRelaunchInput(input: GoalRelaunchLine & { condition: string }): string {
  const reason = input.reason.replace(/\s+/g, ' ').trim();
  return [
    `${GOAL_RELAUNCH_PREFIX} — relaunch ${input.relaunch}/${input.maxRelaunches}: ${reason}`,
    '',
    `Keep working toward the goal: ${input.condition}`,
  ].join('\n');
}

export function parseGoalRelaunchInput(text: unknown): GoalRelaunchLine | null {
  if (typeof text !== 'string') {
    return null;
  }
  const match = RELAUNCH_LINE.exec(text.split('\n', 1)[0]);
  if (match == null) {
    return null;
  }
  return { relaunch: Number(match[1]), maxRelaunches: Number(match[2]), reason: match[3] };
}

export type TConversationGoalStatus =
  | 'active'
  | 'paused'
  | 'waiting_for_human'
  | 'met'
  | 'impossible'
  | 'budget_exhausted'
  | 'cleared';

/** A conversation's goal as GET /api/agents/chat/goal/:conversationId shows it. */
export interface TConversationGoal {
  conversationId: string;
  condition: string;
  status: TConversationGoalStatus;
  startedAt: string;
  relaunches: number;
  maxRelaunches?: number;
  pendingRelaunch: number | null;
  lastVerdict: { verdict: string; reason: string; at: string } | null;
}

export interface TConversationGoalResponse {
  goal: TConversationGoal | null;
}
