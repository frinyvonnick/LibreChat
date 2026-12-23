import { z } from 'zod';

/** Fork (snotra): a reply cut by an update restart opens a new turn with this user
 * message. The client recognizes it by exact equality and shows it greyed out. */
export const SHUTDOWN_RESUME_INPUT =
  'Il y a eu une coupure pour cause de mise à jour. Reprends là où tu en étais.';

/** Written into a tool call of the cut reply that never got a result, so the model
 * does not read an empty result as a finished call. */
export const SHUTDOWN_INTERRUPTED_TOOL_OUTPUT =
  'No result: the server restarted for an update while this tool call was pending. ' +
  'It may or may not have run; check its effect before calling it again. ' +
  'If it was waiting for approval, the approval was not given.';

export function isShutdownResumeInput(text: unknown): boolean {
  return text === SHUTDOWN_RESUME_INPUT;
}

/** Beyond this age a cut is too old to resume. */
export const DEFAULT_SHUTDOWN_RESUME_MAX_AGE_MS = 30 * 60 * 1000;
/** Resumes in a row at most: a reply cut again during its own resume is not resumed twice. */
export const DEFAULT_SHUTDOWN_RESUME_MAX_CONSECUTIVE = 1;
const SHUTDOWN_RESUME_MIN_AGE_MS = 60_000;
const SHUTDOWN_RESUME_MAX_CONSECUTIVE_CAP = 10;

/** `endpoints.agents.shutdownResume`: absent, nothing is resumed. */
export const shutdownResumeConfigSchema = z.object({
  enabled: z.boolean().optional().default(true),
  maxAgeMs: z
    .number()
    .int()
    .min(SHUTDOWN_RESUME_MIN_AGE_MS)
    .optional()
    .default(DEFAULT_SHUTDOWN_RESUME_MAX_AGE_MS),
  maxConsecutive: z
    .number()
    .int()
    .min(1)
    .max(SHUTDOWN_RESUME_MAX_CONSECUTIVE_CAP)
    .optional()
    .default(DEFAULT_SHUTDOWN_RESUME_MAX_CONSECUTIVE),
});

export type TShutdownResumeConfig = z.infer<typeof shutdownResumeConfigSchema>;
