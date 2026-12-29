import {
  toolLoopGuardConfigSchema,
  TOOL_LOOP_DEFAULT_IDENTICAL_CALLS_BEFORE_STOP,
  TOOL_LOOP_DEFAULT_LAST_RESULT_CHARACTERS_MAX,
  TOOL_LOOP_DEFAULT_REPEAT_WINDOW_MILLISECONDS,
  TOOL_LOOP_DEFAULT_IDENTICAL_RESULTS_BEFORE_REDIRECT,
} from './config';
import { configSchema } from '../config';

/** Fork (snotra) tool-loop-guard: `snotra.toolLoopGuard` of librechat.yaml. */
describe('snotra.toolLoopGuard', () => {
  it('gives each threshold its named default', () => {
    const parsed = configSchema.parse({ version: '1.3.19', snotra: { toolLoopGuard: {} } });
    expect(parsed.snotra?.toolLoopGuard).toEqual({
      identicalResultsBeforeRedirect: TOOL_LOOP_DEFAULT_IDENTICAL_RESULTS_BEFORE_REDIRECT,
      identicalCallsBeforeStop: TOOL_LOOP_DEFAULT_IDENTICAL_CALLS_BEFORE_STOP,
      repeatWindowMilliseconds: TOOL_LOOP_DEFAULT_REPEAT_WINDOW_MILLISECONDS,
      lastResultCharactersMax: TOOL_LOOP_DEFAULT_LAST_RESULT_CHARACTERS_MAX,
    });
  });

  it('refuses a stop threshold that does not exceed the redirect one', () => {
    const result = toolLoopGuardConfigSchema.safeParse({
      identicalResultsBeforeRedirect: 4,
      identicalCallsBeforeStop: 4,
    });
    expect(result.success).toBe(false);
  });
});
