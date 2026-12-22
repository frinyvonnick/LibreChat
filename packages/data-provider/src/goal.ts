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

/** How the goal is judged and when it stops, told to the agent on the turn that
 * sets the goal and again in each relaunch: `rules.ts` and the evaluator decide
 * this way, and the agent cannot see either. */
function formatGoalRules(maxTurnsWithoutTool: number): string {
  return [
    'Règles de l’objectif :',
    '- Après chaque tour, un évaluateur relit la fin de la conversation et juge si la condition est remplie. Il ne croit que la preuve montrée par un outil (sortie de test, code de sortie, contenu de fichier) : une affirmation ne suffit pas.',
    '- Si seule la personne peut te débloquer (réponse, accord, accès), appelle l’outil ask_user_question : l’objectif attend sa réponse.',
    `- ${maxTurnsWithoutTool} tours de suite sans appeler d’outil mettent l’objectif en pause.`,
    '- Si la condition ne peut pas être atteinte, dis-le avec la raison.',
  ].join('\n');
}

/** What the model reads in place of `/goal <condition>`; the stored message,
 * shown to the person, keeps what they typed. */
export function formatGoalSetInput(input: {
  condition: string;
  maxTurnsWithoutTool: number;
}): string {
  return [
    `La personne te fixe un objectif (/goal) : ${input.condition}`,
    '',
    'LibreChat te relancera seul jusqu’à ce qu’il soit atteint.',
    formatGoalRules(input.maxTurnsWithoutTool),
  ].join('\n');
}

export function formatGoalRelaunchInput(
  input: GoalRelaunchLine & { condition: string; maxTurnsWithoutTool: number },
): string {
  const reason = input.reason.replace(/\s+/g, ' ').trim();
  return [
    `${GOAL_RELAUNCH_PREFIX} — relaunch ${input.relaunch}/${input.maxRelaunches}: ${reason}`,
    '',
    `Continue vers l’objectif : ${input.condition}`,
    '',
    formatGoalRules(input.maxTurnsWithoutTool),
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
