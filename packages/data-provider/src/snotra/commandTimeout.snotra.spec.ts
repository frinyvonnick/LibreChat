import { CODE_ENVIRONMENT_COMMAND_TIMEOUT_HARD_MAX_MS, configSchema } from '../config';

/**
 * Fork (snotra) command-timeout-30-minutes: a full gate of the Snotra repository runs for about
 * 600 s, over the protocol's five minutes. The protocol ceiling is raised to 30 minutes, so the
 * PC environment of `librechat.yaml` may set it as its per-command limit.
 */
const THIRTY_MINUTES_MS = 30 * 60_000;

function snotraYamlWithLimits(limits: Record<string, number>) {
  return {
    version: '1.0',
    endpoints: {
      agents: {
        statefulCodeSessions: {
          allowedEnvironments: ['conversation'],
          environments: [
            {
              id: 'yvonnick-pc',
              name: "PC d'Yvonnick",
              type: 'attached',
              baseURL: 'https://code.example.com/v1',
              default: true,
              configSchema: { admission: { durableRequests: true }, limits },
            },
          ],
        },
      },
    },
  };
}

describe('a PC command may run for 30 minutes (fork snotra)', () => {
  it('sets the protocol ceiling at 30 minutes', () => {
    expect(CODE_ENVIRONMENT_COMMAND_TIMEOUT_HARD_MAX_MS).toBe(THIRTY_MINUTES_MS);
  });

  it("accepts Snotra's limits: 2 minutes in the foreground, 30 minutes per command", () => {
    const result = configSchema.safeParse(
      snotraYamlWithLimits({
        defaultCommandTimeoutMs: 120_000,
        maxCommandTimeoutMs: THIRTY_MINUTES_MS,
      }),
    );

    expect(result.success ? [] : result.error.issues).toEqual([]);
  });

  it('still refuses a command limit above 30 minutes', () => {
    const result = configSchema.safeParse(
      snotraYamlWithLimits({ maxCommandTimeoutMs: THIRTY_MINUTES_MS + 1 }),
    );

    expect(result.success).toBe(false);
  });
});
