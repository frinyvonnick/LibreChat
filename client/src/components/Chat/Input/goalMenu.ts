import { useMemo } from 'react';
import { isAgentsEndpoint, parseGoalCommand } from 'librechat-data-provider';
import type { PromptOption } from '~/common';
import { useGetStartupConfig } from '~/data-provider';
import { insertTextAtCursor } from '~/utils';

/**
 * Fork (snotra): `/goal` in the `/` menu. It is a command typed in the composer, not a saved
 * prompt: the menu lists it so people find it, a pick writes `/goal ` in the composer, and a
 * `/goal …` line typed after the `/` runs as if sent from the composer.
 */
const GOAL_COMMAND_ID = 'snotra-goal-command';
const GOAL_COMMAND = '/goal';

/**
 * Whether `/goal` works in this chat: the deployment turns goals on (`snotra.goal` of
 * librechat.yaml, without `enabled: false`) and the chat is with an agent. Otherwise the composer
 * sends `/goal` as typed, shows no chip and reads no goal.
 */
export function useGoalAvailable(endpoint: string | null | undefined): boolean {
  const { data: startupConfig } = useGetStartupConfig();
  return startupConfig?.goalEnabled === true && isAgentsEndpoint(endpoint);
}

/**
 * The composer's runner of a `/goal` line typed in the `/` menu, when `/goal` works in this chat
 * (`useGoalAvailable`); undefined otherwise, and the menu then neither lists `/goal` nor runs it.
 */
export function useGoalMenuCommand(
  endpoint: string | null | undefined,
  submit: (data: { text: string }) => unknown,
): ((text: string) => void) | undefined {
  const enabled = useGoalAvailable(endpoint);
  return useMemo(
    () => (enabled ? (text: string) => void submit({ text }) : undefined),
    [enabled, submit],
  );
}

/** The menu's entries: `/goal` first when the composer can run it. */
export function withGoalOption(
  prompts: PromptOption[] | undefined,
  runGoalCommand: ((text: string) => void) | undefined,
  description: string,
): PromptOption[] {
  const saved = prompts ?? [];
  if (runGoalCommand == null) {
    return saved;
  }
  const goal: PromptOption = {
    id: GOAL_COMMAND_ID,
    type: 'prompt',
    label: GOAL_COMMAND,
    value: GOAL_COMMAND,
    description,
  };
  return [goal, ...saved];
}

/** Enter on the menu's search: runs `/goal`, `/goal clear` or `/goal <condition>`; true when run. */
export function runGoalLine(text: string, runGoalCommand?: (text: string) => void): boolean {
  if (runGoalCommand == null || parseGoalCommand(text) == null) {
    return false;
  }
  runGoalCommand(text);
  return true;
}

/** A pick of the `/goal` entry writes `/goal ` in the composer, sending nothing; true when it was. */
export function pickGoalOption(
  option: PromptOption,
  textArea: HTMLTextAreaElement | null,
): boolean {
  if (option.id !== GOAL_COMMAND_ID) {
    return false;
  }
  if (textArea) {
    insertTextAtCursor(textArea, `${GOAL_COMMAND} `);
  }
  return true;
}
