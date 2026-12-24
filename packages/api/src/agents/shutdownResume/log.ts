import { logger, tenantStorage, withProtectedTelemetryScope } from '@librechat/data-schemas';
import type { ShutdownResumeDropReason } from './rules';

/** Why the stopping instance leaves its resumes held until after its forced exit. */
export type ShutdownResumeHoldReason = 'GENERATIONS_NOT_DRAINED' | 'RELEASE_FAILED';

/** Why the deposit stopped before queuing every resume. */
export type ShutdownResumeDepositStop = 'LIST_FAILED' | 'FORCED_EXIT_NEAR';

/** The lines a shutdown resume writes: fixed codes and counts, never an id or any content. */
export type ShutdownResumeLogLine =
  | { event: 'deposited'; queued: number; skipped: number; failed: number }
  | { event: 'deposit-stopped'; reason: ShutdownResumeDepositStop }
  | { event: 'released'; released: number }
  | { event: 'held'; reason: ShutdownResumeHoldReason }
  | { event: 'started' }
  | { event: 'waiting'; reason: 'BACKGROUND_STATE_UNREADABLE' }
  | { event: 'dropped'; reason: ShutdownResumeDropReason };

function fieldsOf(line: ShutdownResumeLogLine): string {
  switch (line.event) {
    case 'deposited':
      return ` queued=${line.queued} skipped=${line.skipped} failed=${line.failed}`;
    case 'released':
      return ` released=${line.released}`;
    case 'deposit-stopped':
    case 'held':
    case 'waiting':
    case 'dropped':
      return ` reason=${line.reason}`;
    case 'started':
      return '';
  }
}

const WARNINGS: ReadonlySet<ShutdownResumeLogLine['event']> = new Set([
  'deposit-stopped',
  'held',
  'waiting',
]);

/**
 * Fork (snotra): writes one shutdown resume line that stays readable in prod. A delivery runs
 * in the trigger engine's protected scope, where the logger replaces every line by a fixed
 * "details withheld" message, and in the person's request context, which the transports add
 * to every line. This line leaves both, which it may do because it is built from the known
 * fields only; they go in the message, which every transport prints.
 */
export function logShutdownResume(line: ShutdownResumeLogLine): void {
  const message = `[shutdown-resume] ${line.event}${fieldsOf(line)}`;
  const level = WARNINGS.has(line.event) ? 'warn' : 'info';
  tenantStorage.run({}, () => withProtectedTelemetryScope(undefined, () => logger[level](message)));
}
