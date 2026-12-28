import type { CodeBridgeFetch } from '../code/bridge';
import { BACKGROUND_TOOL_INVOCATION_CONFIG_KEY } from '~/agents/invocation';
import { createAttachedWorkspaceBashTool } from '../code/command';

/**
 * Fork (snotra) foreground-command-15-minutes: nothing touches a turn while a foreground command
 * runs, and the job store drops a running turn after 20 minutes without activity. A foreground
 * command therefore stops at 15 minutes; a background call renews its own lease and keeps the
 * 30-minute ceiling.
 */
const MINUTE_MS = 60_000;
const background = { configurable: { [BACKGROUND_TOOL_INVOCATION_CONFIG_KEY]: true } };

function commandResponse(overrides: Record<string, unknown> = {}): Response {
  return new Response(
    JSON.stringify({
      protocolVersion: 1,
      operation: 'execute_command',
      workspaceId: 'project-a',
      exitCode: 0,
      stdout: 'ready\n',
      stderr: '',
      truncated: false,
      timedOut: false,
      ...overrides,
    }),
  );
}

function bashToolOnSnotraPc(fetchImpl: CodeBridgeFetch) {
  return createAttachedWorkspaceBashTool({
    baseUrl: 'https://code.example.com/v1',
    authHeaders: () => ({}),
    workspaceId: 'project-a',
    maxTimeoutMs: 30 * MINUTE_MS,
    defaultTimeoutMs: 2 * MINUTE_MS,
    fetchImpl,
  });
}

function sentTimeoutsMs(fetchImpl: CodeBridgeFetch): number[] {
  return (fetchImpl as jest.Mock).mock.calls.map(
    ([, init]) => JSON.parse(String(init?.body)).timeoutMs,
  );
}

describe('a foreground command stops at 15 minutes (fork snotra)', () => {
  it('brings a 20-minute foreground command down to 15 minutes', async () => {
    const fetchImpl: CodeBridgeFetch = jest.fn(async () => commandResponse());

    await bashToolOnSnotraPc(fetchImpl).invoke({ command: 'npm test', timeoutMs: 20 * MINUTE_MS });

    expect(sentTimeoutsMs(fetchImpl)).toEqual([15 * MINUTE_MS]);
  });

  it('lets the same command run 20 minutes in the background, and 30 by default', async () => {
    const fetchImpl: CodeBridgeFetch = jest.fn(async () => commandResponse());
    const bashTool = bashToolOnSnotraPc(fetchImpl);

    await bashTool.invoke({ command: 'npm test', timeoutMs: 20 * MINUTE_MS }, background);
    await bashTool.invoke({ command: 'npm test' }, background);

    expect(sentTimeoutsMs(fetchImpl)).toEqual([20 * MINUTE_MS, 30 * MINUTE_MS]);
  });

  it('says on a timeout that the foreground stops at 15 minutes and the background goes further', async () => {
    const fetchImpl: CodeBridgeFetch = jest.fn(async () =>
      commandResponse({ exitCode: null, stdout: '', timedOut: true }),
    );

    const output = await bashToolOnSnotraPc(fetchImpl).invoke({
      command: 'npm run gate',
      timeoutMs: 20 * MINUTE_MS,
    });

    expect(output).toContain(
      'Command reached timeoutMs: 900000. Before retrying, check for partial side effects. A foreground command runs for at most 900000 milliseconds; for a longer one, use run_in_background: true if available, which allows up to 1800000 milliseconds.',
    );
  });
});
