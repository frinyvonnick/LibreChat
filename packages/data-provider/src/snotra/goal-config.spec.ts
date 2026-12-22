import {
  DEFAULT_GOAL_EVALUATOR_MAX_OUTPUT_TOKENS,
  DEFAULT_GOAL_EVALUATOR_TIMEOUT_MS,
  DEFAULT_GOAL_TRANSCRIPT_MAX_CHARS,
  DEFAULT_GOAL_MAX_RELAUNCHES,
  DEFAULT_GOAL_MAX_DURATION_MS,
  DEFAULT_GOAL_MAX_TURNS_WITHOUT_TOOL,
} from './goal-config';
import { configSchema } from '../config';

/** `/goal` is set by `snotra.goal` of librechat.yaml; without it, nothing changes. */
describe('snotra.goal of librechat.yaml', () => {
  const parseGoal = (goal: unknown) => configSchema.safeParse({ version: '1.0', snotra: { goal } });

  it('reads the evaluator and fills the budget with its defaults', () => {
    const parsed = configSchema.parse({
      version: '1.0',
      snotra: { goal: { evaluator: { endpoint: 'Qwen4-35B-A3B', model: 'Qwen4-35B-A3B' } } },
    });
    expect(parsed.snotra?.goal).toEqual({
      enabled: true,
      evaluator: {
        endpoint: 'Qwen4-35B-A3B',
        model: 'Qwen4-35B-A3B',
        maxOutputTokens: DEFAULT_GOAL_EVALUATOR_MAX_OUTPUT_TOKENS,
        timeoutMs: DEFAULT_GOAL_EVALUATOR_TIMEOUT_MS,
        transcriptMaxChars: DEFAULT_GOAL_TRANSCRIPT_MAX_CHARS,
      },
      maxRelaunches: DEFAULT_GOAL_MAX_RELAUNCHES,
      maxDurationMs: DEFAULT_GOAL_MAX_DURATION_MS,
      maxTurnsWithoutTool: DEFAULT_GOAL_MAX_TURNS_WITHOUT_TOOL,
    });
  });

  it('refuses a goal without an evaluator model or with a budget out of bounds', () => {
    for (const goal of [
      {},
      { evaluator: { endpoint: 'Qwen4-35B-A3B' } },
      { evaluator: { endpoint: 'e', model: 'm' }, maxRelaunches: 0 },
      { evaluator: { endpoint: 'e', model: 'm' }, maxTurnsWithoutTool: 0 },
      { evaluator: { endpoint: 'e', model: 'm' }, maxDurationMs: 59_999 },
    ]) {
      expect(parseGoal(goal).success).toBe(false);
    }
  });

  it('refuses request fields of its own on the evaluator: they belong to its endpoint', () => {
    const addParams = { chat_template_kwargs: { enable_thinking: false } };
    expect(parseGoal({ evaluator: { endpoint: 'e', model: 'm', addParams } }).success).toBe(false);
  });

  it('no longer reads the goal under endpoints.agents', () => {
    const parsed = configSchema.parse({
      version: '1.0',
      endpoints: { agents: { goal: { evaluator: { endpoint: 'e', model: 'm' } } } },
    });
    expect(parsed.snotra?.goal).toBeUndefined();
    expect((parsed.endpoints?.agents as Record<string, unknown> | undefined)?.goal).toBeUndefined();
  });
});
