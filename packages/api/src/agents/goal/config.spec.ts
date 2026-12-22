import { normalizeLoadedConfig } from '@librechat/data-schemas';
import {
  configSchema,
  DEFAULT_GOAL_MAX_RELAUNCHES,
  DEFAULT_GOAL_MAX_DURATION_MS,
  DEFAULT_GOAL_MAX_TURNS_WITHOUT_TOOL,
  DEFAULT_GOAL_TRANSCRIPT_MAX_CHARS,
} from 'librechat-data-provider';
import type { TCustomConfig } from 'librechat-data-provider';
import { readGoalConfig } from './config';

/** The app keeps librechat.yaml as written (`normalizeLoadedConfig`), without the schema's
 *  defaults: the goal's budget must still come out whole. */
function loaded(input: TCustomConfig) {
  return { config: normalizeLoadedConfig(input, configSchema.parse(input) as TCustomConfig) };
}

describe('readGoalConfig', () => {
  it('reads snotra.goal of librechat.yaml with the budget defaults filled', () => {
    const goal = readGoalConfig(
      loaded({ version: '1.0', snotra: { goal: { evaluator: { endpoint: 'e', model: 'm' } } } }),
    );

    expect(goal).toMatchObject({
      enabled: true,
      evaluator: {
        endpoint: 'e',
        model: 'm',
        transcriptMaxChars: DEFAULT_GOAL_TRANSCRIPT_MAX_CHARS,
      },
      maxRelaunches: DEFAULT_GOAL_MAX_RELAUNCHES,
      maxDurationMs: DEFAULT_GOAL_MAX_DURATION_MS,
      maxTurnsWithoutTool: DEFAULT_GOAL_MAX_TURNS_WITHOUT_TOOL,
    });
  });

  it('keeps the values the yaml writes', () => {
    const goal = readGoalConfig(
      loaded({
        version: '1.0',
        snotra: { goal: { evaluator: { endpoint: 'e', model: 'm' }, maxRelaunches: 7 } },
      }),
    );

    expect(goal?.maxRelaunches).toBe(7);
  });

  it('gives nothing without the block', () => {
    expect(readGoalConfig(loaded({ version: '1.0' }))).toBeUndefined();
    expect(readGoalConfig(undefined)).toBeUndefined();
  });
});
