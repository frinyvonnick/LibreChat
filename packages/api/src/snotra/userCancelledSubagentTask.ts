/**
 * Fork (snotra) user-cancel-wakeup: upstream wakes no parent for a cancelled background task,
 * since a parent that cancelled by its own tool already has the answer. A task the person stops
 * with the « Arrêter la tâche » button was cancelled behind the parent's back, and the parent
 * kept saying the work was going on (recette du 27/12). The button's route marks the task here
 * before the store cancels it, and drops the mark when nothing was cancelled (a task already
 * finished, or cancelled by its parent); the wake-up of a cancelled task reads the mark and
 * wakes the parent with the cancelled result. Reading does not erase: a wake-up replayed with
 * the same claim must find the mark again. The mark ends with its delay, since nothing here
 * learns when the wake-up was delivered. It lives in this process: a restart between the stop
 * and the wake-up loses it, and the parent then stays silent, as upstream.
 */
import type { SubagentTaskControlCommand, SubagentTaskControlResult } from '@librechat/agents';

/** How long a stop waits for the wake-up of its task. */
export const USER_CANCELLED_SUBAGENT_TASK_TTL_MS = 60 * 60 * 1000;

/** Stops the person asked for, and when each was asked. */
const stoppedAt = new Map<string, number>();

function key(userId: string, taskId: string): string {
  return `${userId}\u0000${taskId}`;
}

function forgetExpired(now: number): void {
  for (const [entry, at] of stoppedAt) {
    if (now - at > USER_CANCELLED_SUBAGENT_TASK_TTL_MS) stoppedAt.delete(entry);
  }
}

/** The person asked to stop this task, through the stop button. */
export function noteUserCancelledSubagentTask(userId: string, taskId: string): void {
  const now = Date.now();
  forgetExpired(now);
  stoppedAt.set(key(userId, taskId), now);
}

/** Whether the person stopped this task with the button, within the delay. */
export function isUserCancelledSubagentTask(userId: string, taskId: string): boolean {
  forgetExpired(Date.now());
  return stoppedAt.has(key(userId, taskId));
}

export function forgetUserCancelledSubagentTask(userId: string, taskId: string): void {
  stoppedAt.delete(key(userId, taskId));
}

/**
 * Runs the button's control, marking a cancel before it so that the wake-up it starts finds
 * the mark; a cancel that stopped nothing leaves no mark.
 */
export async function controlMarkingUserCancel<T extends SubagentTaskControlResult>(
  userId: string,
  taskId: string,
  command: SubagentTaskControlCommand,
  control: () => Promise<T>,
): Promise<T> {
  if (command.action !== 'cancel') return control();
  noteUserCancelledSubagentTask(userId, taskId);
  const result = await control();
  if (result.status !== 'cancelled') forgetUserCancelledSubagentTask(userId, taskId);
  return result;
}
