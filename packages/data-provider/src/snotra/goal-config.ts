import { z } from 'zod';

/** `/goal` defaults: the evaluator answers in a short JSON object, so a few hundred
 * tokens are enough; the budget bounds a loop that never meets its condition. */
export const DEFAULT_GOAL_EVALUATOR_MAX_OUTPUT_TOKENS = 400;
export const DEFAULT_GOAL_EVALUATOR_TIMEOUT_MS = 120_000;
export const DEFAULT_GOAL_TRANSCRIPT_MAX_CHARS = 12_000;
export const DEFAULT_GOAL_MAX_RELAUNCHES = 50;
export const DEFAULT_GOAL_MAX_DURATION_MS = 8 * 60 * 60 * 1000;
export const DEFAULT_GOAL_MAX_TURNS_WITHOUT_TOOL = 3;

/**
 * `snotra.goal` of librechat.yaml. `/goal <condition>` keeps an agent working across turns:
 * after each turn, the evaluator model reads the end of the conversation and the agent is
 * relaunched until the condition is met or the budget runs out. Without this key, nothing changes.
 *
 * The evaluator names a custom endpoint of its own: request fields it alone needs (one that turns
 * a model's reasoning off, say) go in that endpoint's `addParams`, never here.
 */
export const goalConfigSchema = z
  .object({
    enabled: z.boolean().optional().default(true),
    evaluator: z
      .object({
        /** A custom endpoint of `endpoints.custom` whose key and address the server holds. */
        endpoint: z.string().min(1),
        model: z.string().min(1),
        maxOutputTokens: z
          .number()
          .int()
          .min(16)
          .max(4_096)
          .optional()
          .default(DEFAULT_GOAL_EVALUATOR_MAX_OUTPUT_TOKENS),
        timeoutMs: z
          .number()
          .int()
          .min(1_000)
          .max(600_000)
          .optional()
          .default(DEFAULT_GOAL_EVALUATOR_TIMEOUT_MS),
        /** The evaluator reads this many characters from the end of the conversation. */
        transcriptMaxChars: z
          .number()
          .int()
          .min(1_000)
          .max(200_000)
          .optional()
          .default(DEFAULT_GOAL_TRANSCRIPT_MAX_CHARS),
      })
      .strict(),
    maxRelaunches: z
      .number()
      .int()
      .min(1)
      .max(10_000)
      .optional()
      .default(DEFAULT_GOAL_MAX_RELAUNCHES),
    maxDurationMs: z.number().int().min(60_000).optional().default(DEFAULT_GOAL_MAX_DURATION_MS),
    /** Turns in a row that call no tool before the goal pauses. */
    maxTurnsWithoutTool: z
      .number()
      .int()
      .min(1)
      .max(100)
      .optional()
      .default(DEFAULT_GOAL_MAX_TURNS_WITHOUT_TOOL),
  })
  .strict();

export type TGoalConfig = z.infer<typeof goalConfigSchema>;
