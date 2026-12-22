import { useLocalize } from '@librechat/client';
import { parseGoalRelaunchInput } from 'librechat-data-provider';
import type { ReactNode } from 'react';

/** Fork (snotra): a `/goal` relaunch, sent by the server as a user turn. */
export const isGoalRelaunchText = (text: string): boolean => parseGoalRelaunchInput(text) != null;

/** A `/goal` relaunch as the transcript shows it: its first line, in the person's language. The
 * instruction to the agent below it stays hidden. */
export default function GoalRelaunchText({ text }: { text: string }): ReactNode {
  const localize = useLocalize();
  const line = parseGoalRelaunchInput(text);
  if (line == null) {
    return text;
  }
  return (
    <span className="text-text-secondary">
      {localize('com_ui_goal_relaunch', {
        0: line.relaunch,
        1: line.maxRelaunches,
        2: line.reason,
      })}
    </span>
  );
}
