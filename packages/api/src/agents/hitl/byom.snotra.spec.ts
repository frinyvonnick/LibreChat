import type { CodeApprovalMode, CodeEnvironmentPermissionDecision } from 'librechat-data-provider';
import type { AttachedCodeEnvironmentPolicySettings } from './byom';
import {
  buildAttachedCodeEnvironmentAdmissionHooks,
  createAttachedCodeEnvironmentPolicyHook,
} from './byom';

/**
 * Snotra: a background task on the PC follows the access mode like a command. Since the PC's own
 * background tools were retired, a long command is `bash_tool` with `run_in_background: true`, so
 * the machine's command permission and the turn's approval mode must govern it as they govern
 * `bash_tool` in the foreground.
 */
const signal = new AbortController().signal;
const agentId = 'attached-agent';
const backgroundCommand = { command: 'npm test', run_in_background: true };

function machine(
  setting?: CodeEnvironmentPermissionDecision,
): Map<string, AttachedCodeEnvironmentPolicySettings> {
  return new Map([
    [
      agentId,
      {
        configSchema: {
          permissions: {
            fileWrite: { allowed: ['allow', 'ask', 'deny'], default: 'ask' },
            commandExecution: { allowed: ['allow', 'ask', 'deny'], default: 'ask' },
          },
        },
        ...(setting != null ? { settings: { permissions: { commandExecution: setting } } } : {}),
      },
    ],
  ]);
}

function decide(
  settings: Map<string, AttachedCodeEnvironmentPolicySettings>,
  mode: CodeApprovalMode,
  {
    executingAgentId = agentId as string | null,
    toolInput = backgroundCommand as Record<string, unknown>,
  } = {},
) {
  const hook = createAttachedCodeEnvironmentPolicyHook(new Set([agentId]), settings, mode);
  return hook(
    { toolName: 'bash_tool', executingAgentId: executingAgentId ?? undefined, toolInput } as never,
    signal,
  );
}

describe('a background command on the PC follows the access mode like a command', () => {
  test.each<CodeApprovalMode>(['ask', 'acceptEdits'])('asks in %s mode', async (mode) => {
    await expect(decide(machine(), mode)).resolves.toMatchObject({ decision: 'ask' });
  });

  test('passes in fullAccess mode', async () => {
    await expect(decide(machine(), 'fullAccess')).resolves.toEqual({ decision: 'allow' });
  });

  test.each<[CodeEnvironmentPermissionDecision, CodeApprovalMode]>([
    ['deny', 'fullAccess'],
    ['deny', 'ask'],
    ['allow', 'ask'],
    ['allow', 'acceptEdits'],
    ['allow', 'fullAccess'],
  ])(
    'applies a machine setting of %s in %s mode as for a foreground command',
    async (setting, mode) => {
      const foreground = await decide(machine(setting), mode, {
        toolInput: { command: 'npm test' },
      });
      await expect(decide(machine(setting), mode)).resolves.toEqual(foreground);
    },
  );

  test('denies a background command no agent can be held to', async () => {
    await expect(
      decide(machine(), 'fullAccess', { executingAgentId: null }),
    ).resolves.toMatchObject({ decision: 'deny' });
  });

  test('can pause the run at admission only while commands ask', () => {
    const pauses = (mode: CodeApprovalMode) =>
      buildAttachedCodeEnvironmentAdmissionHooks(new Set([agentId]), machine(), mode).some(
        (entry) => entry.toolNames?.includes('bash_tool') === true,
      );

    expect(pauses('ask')).toBe(true);
    expect(pauses('fullAccess')).toBe(false);
  });
});
