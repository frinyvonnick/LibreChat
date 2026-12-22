import { z } from 'zod';
import { snotraShutdownSchema } from './shutdown';

/**
 * Fork (snotra): the fork's own settings, under the `snotra:` key of librechat.yaml.
 *
 * Every setting the fork adds lives here, never in upstream's schema: an upgrade then meets one
 * line in `configSchema` instead of a block in each upstream section. Each feature adds its own
 * key to this object. Strict, so a misspelled key fails at load instead of being dropped.
 * Read on the server from `appConfig.config.snotra`; librechat.yaml alone sets it.
 */
export const snotraConfigSchema = z
  .object({
    shutdown: snotraShutdownSchema.optional(),
  })
  .strict();

export type TSnotraConfig = z.infer<typeof snotraConfigSchema>;
