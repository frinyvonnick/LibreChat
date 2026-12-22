import { logger } from '@librechat/data-schemas';
import type { ShutdownTaskOptions } from '../../app/shutdown';
import { registerShutdownTask } from '../../app/shutdown';

/**
 * Fork (snotra): a rolling update stops the old instance once the new one is healthy. Upstream
 * then stops every generation at once (`generation job manager prepare`, pre-drain, priority
 * 100), cutting running answers. This grace runs just before: new generations are refused and
 * the running ones of this process may finish, until none is left or the grace ends.
 */

/** How often the wait checks whether this process still runs a generation. */
const GENERATION_GRACE_POLL_MS = 1_000;

/** Runs before upstream's pre-drain task that stops the generations (priority 100). */
const GENERATION_GRACE_TASK_OPTIONS: ShutdownTaskOptions = { phase: 'pre-drain', priority: 200 };

export interface GenerationGraceManager {
  refuseNewJobs(): void;
  getOwnedJobCount(): number;
}

/** Resolves whether every generation of this process finished within `graceMs`. */
export async function waitForRunningGenerations(
  manager: GenerationGraceManager,
  graceMs: number,
  pollMs: number = GENERATION_GRACE_POLL_MS,
): Promise<boolean> {
  manager.refuseNewJobs();
  const deadline = Date.now() + Math.max(0, graceMs);
  while (manager.getOwnedJobCount() > 0) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      logger.warn(
        `[Snotra] ${manager.getOwnedJobCount()} generation(s) still running at the end of the shutdown grace`,
      );
      return false;
    }
    await new Promise((resolve) => setTimeout(resolve, Math.min(pollMs, remaining)));
  }
  return true;
}

/**
 * Registers the grace as a shutdown task; with no grace (`snotra.shutdown.generationGraceMs`
 * absent or 0), registers nothing and shutdown keeps upstream's behaviour.
 */
export function registerGenerationGrace(
  graceMs: number | undefined,
  manager: GenerationGraceManager,
  register: typeof registerShutdownTask = registerShutdownTask,
): void {
  if (!graceMs || graceMs <= 0) {
    return;
  }
  register(
    'snotra generation grace',
    async () => {
      await waitForRunningGenerations(manager, graceMs);
    },
    GENERATION_GRACE_TASK_OPTIONS,
  );
}
