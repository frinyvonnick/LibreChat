import { getCodeBridgeWorkerStatus } from '../code/bridge';
import {
  resolveAttachedWorkspaceCommandTimeoutDefault,
  resolveAttachedWorkspaceCommandTimeoutMax,
} from '../code/command';

/**
 * Fork (snotra) command-timeout-30-minutes: a full gate of the Snotra repository runs for about
 * 600 s. The PC announces 30 minutes, the environment sets 30 minutes per command and 2 minutes in
 * the foreground; the gate then runs as a single background command.
 */
const THIRTY_MINUTES_MS = 30 * 60_000;
const snotraPcConfigSchema = {
  admission: { durableRequests: true },
  limits: { defaultCommandTimeoutMs: 120_000, maxCommandTimeoutMs: THIRTY_MINUTES_MS },
};

describe('a PC command may run for 30 minutes (fork snotra)', () => {
  it('reads the status of a PC that announces 30 minutes per command', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          protocolVersion: 1,
          workerId: 'yvonnick-pc',
          online: true,
          ready: true,
          leaseExpiresInMs: 30_000,
          maxCommandTimeoutMs: THIRTY_MINUTES_MS,
          capabilities: { statefulWorkspace: true, sandboxProfile: 'mxc', runtimes: ['cmd'] },
        }),
      ),
    );

    await expect(
      getCodeBridgeWorkerStatus({
        baseURL: 'https://code.example.com/v1/',
        token: 'administrator-token',
        workerId: 'yvonnick-pc',
        fetchImpl,
      }),
    ).resolves.toMatchObject({ status: 'ready', maxCommandTimeoutMs: THIRTY_MINUTES_MS });
  });

  it('gives a command, background included, up to 30 minutes', () => {
    expect(resolveAttachedWorkspaceCommandTimeoutMax(snotraPcConfigSchema, THIRTY_MINUTES_MS)).toBe(
      THIRTY_MINUTES_MS,
    );
  });

  it('gives a foreground command without timeoutMs 2 minutes', () => {
    expect(resolveAttachedWorkspaceCommandTimeoutDefault(120_000, THIRTY_MINUTES_MS)).toBe(120_000);
  });

  it('still caps a PC that announces more than 30 minutes', () => {
    expect(
      resolveAttachedWorkspaceCommandTimeoutMax(
        { ...snotraPcConfigSchema, limits: { maxCommandTimeoutMs: 60 * 60_000 } },
        60 * 60_000,
      ),
    ).toBe(THIRTY_MINUTES_MS);
  });
});
