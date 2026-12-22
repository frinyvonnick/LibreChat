import { z } from 'zod';

/**
 * Fork (snotra): the longest wait for running generations once shutdown starts. Upstream forces
 * the exit 60 s after the signal (`packages/api/src/app/shutdown.ts`) and keeps a 10 s teardown
 * reserve after stopping the generations; this cap leaves both their time.
 */
export const SHUTDOWN_GENERATION_GRACE_MAX_MS = 45_000;

/**
 * `snotra.shutdown` of librechat.yaml. `generationGraceMs`: on a rolling update, how long the
 * generations this process runs may go on, new ones refused, before upstream stops them. 0, the
 * default, keeps upstream's behaviour.
 */
export const snotraShutdownSchema = z
  .object({
    generationGraceMs: z.number().int().min(0).max(SHUTDOWN_GENERATION_GRACE_MAX_MS).default(0),
  })
  .strict();

export type TSnotraShutdownConfig = z.infer<typeof snotraShutdownSchema>;
