/**
 * Fork (snotra) foreground-command-15-minutes: nothing touches a turn while a foreground command
 * runs, and the job store drops a running turn after 20 minutes without activity
 * (`InMemoryJobStore` stale timeout, `RedisJobStore` running TTL). A foreground command stops at
 * 15 minutes, under that threshold; a background call renews its own lease and keeps the
 * deployment ceiling.
 */
export const ATTACHED_FOREGROUND_COMMAND_MAX_TIMEOUT_MS = 15 * 60_000;

/** The execution timeout sent for a call: a foreground call never exceeds 15 minutes. */
export function capForegroundCommandTimeout(timeoutMs: number, background: boolean): number {
  return background ? timeoutMs : Math.min(timeoutMs, ATTACHED_FOREGROUND_COMMAND_MAX_TIMEOUT_MS);
}

/**
 * The advice after a timeout when the deployment ceiling exceeds the foreground cap, or null to
 * keep the upstream advice.
 */
export function foregroundTimeoutAdvice(timeoutMs: number, maxTimeoutMs: number): string | null {
  if (maxTimeoutMs <= ATTACHED_FOREGROUND_COMMAND_MAX_TIMEOUT_MS) return null;
  return `\nCommand reached timeoutMs: ${timeoutMs}. Before retrying, check for partial side effects. A foreground command runs for at most ${ATTACHED_FOREGROUND_COMMAND_MAX_TIMEOUT_MS} milliseconds; for a longer one, use run_in_background: true if available, which allows up to ${maxTimeoutMs} milliseconds.`;
}
