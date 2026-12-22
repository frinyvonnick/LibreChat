import {
  ContentTypes,
  parseGoalCommand,
  formatGoalSetInput,
  parseGoalRelaunchInput,
} from 'librechat-data-provider';
import type { TGoalConfig } from 'librechat-data-provider';

type HistoryRow = {
  text?: string;
  content?: unknown;
  isCreatedByUser?: boolean;
  tokenCount?: number;
};

function goalsOn(goalConfig: TGoalConfig | undefined): goalConfig is TGoalConfig {
  return goalConfig != null && goalConfig.enabled !== false;
}

/**
 * The row the model reads for a `/goal <condition>` message: the goal with the rules it is
 * judged by, on its own turn and later as history, so the prompt prefix stays the same. The
 * stored row, shown to the person, keeps what they typed: this returns a copy, without its
 * stored token count so the framed text is counted. Any other row comes back as it is.
 */
export function frameGoalRow<Row extends HistoryRow>(row: Row, goalConfig?: TGoalConfig): Row {
  if (!goalsOn(goalConfig) || row?.isCreatedByUser !== true) {
    return row;
  }
  const command = parseGoalCommand(row.text);
  if (command?.kind !== 'set') {
    return row;
  }
  const framed = formatGoalSetInput({
    condition: command.condition,
    maxTurnsWithoutTool: goalConfig.maxTurnsWithoutTool,
  });
  let content = row.content;
  if (Array.isArray(content)) {
    const parts = content as Array<{ type?: string; text?: string } | null>;
    const index = parts.findIndex((part) => part?.type === ContentTypes.TEXT);
    content = parts.map((part, i) => (i === index ? { ...part, text: framed } : part));
  }
  return { ...row, text: framed, content, tokenCount: undefined };
}

/**
 * A `/goal` command or a goal relaunch is a task for this conversation, not something about the
 * person: the memory agent skips that turn.
 */
export function isGoalTurn(row: HistoryRow | undefined, goalConfig?: TGoalConfig): boolean {
  if (!goalsOn(goalConfig) || row?.isCreatedByUser !== true) {
    return false;
  }
  return parseGoalCommand(row.text) != null || parseGoalRelaunchInput(row.text) != null;
}
