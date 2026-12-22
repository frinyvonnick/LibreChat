import { goalConfigSchema } from 'librechat-data-provider';
import type { TGoalConfig } from 'librechat-data-provider';
import type { AppConfig } from '@librechat/data-schemas';

/**
 * `snotra.goal` of librechat.yaml with its defaults filled; undefined when the deployment has no
 * such block. The app keeps the yaml as written, without the schema's defaults, so they are
 * filled here; the loader has already refused an invalid block. Every reader of the `/goal`
 * setting goes through here.
 */
export function readGoalConfig(
  appConfig?: Pick<AppConfig, 'config'> | null,
): TGoalConfig | undefined {
  const goal = appConfig?.config?.snotra?.goal;
  return goal == null ? undefined : goalConfigSchema.parse(goal);
}
