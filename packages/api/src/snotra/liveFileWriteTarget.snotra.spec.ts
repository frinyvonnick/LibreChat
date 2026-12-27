import type { HookCallback } from '@librechat/agents';
import type { CodeExecutionContext } from '~/agents/execution';
import { createLiveFileWriteApproval, noteLiveFileWriteApproval } from './liveFileWriteApproval';
import { noteLiveFileWriteAgentContext, registerRunLiveFileWrite } from './liveFileWriteTarget';
import { createAttachedCodeEnvironmentPolicyHook } from '~/agents/hitl/byom';
import { observeLiveFileWrite, settleLiveFileWrite } from './liveFileWrite';

const CODER = 'agent_coder_leger';

const attachedContext = {
  baseUrl: 'http://relay.test/v1',
  codeSessionKey: 'session',
  executionProfile: 'stateful',
  statefulSessions: true,
  environmentType: 'attached',
  environmentId: 'yvonnick-pc',
  bridgeWorkerId: 'yvonnick-pc',
  codeWorkspace: {
    environmentId: 'yvonnick-pc',
    workspaceId: 'projet',
    operations: ['read_file', 'write_file'],
  },
} as unknown as CodeExecutionContext;

/** The run step and argument deltas of one `create_file` call, its arguments cut at `cuts`. */
function updates(runId: string, callId: string, subagentRunId?: string, cuts = [40]) {
  const args = JSON.stringify({ path: 'workspace/hello.gd', content: 'extends Node\n' });
  const bounds = [0, ...cuts, args.length];
  return [
    {
      phase: 'run_step',
      subagentAgentId: CODER,
      subagentRunId,
      data: {
        id: `${runId}_step`,
        stepDetails: { tool_calls: [{ id: callId, name: 'create_file' }] },
      },
    },
    ...bounds.slice(1).map((end, index) => ({
      phase: 'run_step_delta',
      subagentAgentId: CODER,
      subagentRunId,
      data: {
        id: `${runId}_step`,
        delta: {
          tool_calls: [
            index === 0
              ? { id: callId, name: 'create_file', args: args.slice(0, end), index: 0 }
              : { args: args.slice(bounds[index], end), index: 0 },
          ],
        },
      },
    })),
  ];
}

function recordingWrite(calls: Record<string, unknown>[]) {
  return async (params: Record<string, unknown> & { content: string }) => {
    calls.push(params);
    return { created: true, bytesWritten: params.content.length } as never;
  };
}

describe('registerRunLiveFileWrite', () => {
  it('writes the previews of a child to the workspace its own context selected', async () => {
    // The parent (Snotra) has no code tool, so no context of its own: the child brings its own.
    const calls: Record<string, unknown>[] = [];
    const registered = registerRunLiveFileWrite({
      runId: 'run_a',
      config: { agentIds: [CODER] },
      codeExecutionContext: undefined,
      writeWorkspaceFile: recordingWrite(calls),
    });
    expect(registered).toBe(true);
    noteLiveFileWriteApproval('run_a', async () => true);
    noteLiveFileWriteAgentContext('run_a', CODER, attachedContext);
    for (const update of updates('run_a', 'call_a')) observeLiveFileWrite('run_a', update);
    await settleLiveFileWrite('call_a');
    expect(calls.length).toBeGreaterThan(0);
    expect(calls[calls.length - 1]).toMatchObject({
      file_path: 'hello.gd',
      content: 'extends Node\n',
      workspace_id: 'projet',
      codeApiBaseUrl: 'http://relay.test/v1',
      bridgeWorkerId: 'yvonnick-pc',
    });
  });

  it('writes nothing for an agent without an attached machine allowed to write_file', async () => {
    const calls: Record<string, unknown>[] = [];
    registerRunLiveFileWrite({
      runId: 'run_b',
      config: { agentIds: [CODER] },
      codeExecutionContext: undefined,
      writeWorkspaceFile: recordingWrite(calls),
    });
    for (const update of updates('run_b', 'call_b')) observeLiveFileWrite('run_b', update);
    await settleLiveFileWrite('call_b');

    registerRunLiveFileWrite({
      runId: 'run_c',
      config: { agentIds: [CODER] },
      codeExecutionContext: undefined,
      writeWorkspaceFile: recordingWrite(calls),
    });
    noteLiveFileWriteAgentContext('run_c', CODER, {
      ...attachedContext,
      environmentType: 'managed',
    } as CodeExecutionContext);
    for (const update of updates('run_c', 'call_c')) observeLiveFileWrite('run_c', update);
    await settleLiveFileWrite('call_c');

    registerRunLiveFileWrite({
      runId: 'run_d',
      config: { agentIds: [CODER] },
      codeExecutionContext: undefined,
      writeWorkspaceFile: recordingWrite(calls),
    });
    noteLiveFileWriteAgentContext('run_d', CODER, {
      ...attachedContext,
      codeWorkspace: { ...attachedContext.codeWorkspace!, operations: ['read_file'] },
    } as CodeExecutionContext);
    for (const update of updates('run_d', 'call_d')) observeLiveFileWrite('run_d', update);
    await settleLiveFileWrite('call_d');

    expect(calls).toEqual([]);
  });

  it('registers nothing without the setting or without write_file', () => {
    const writeWorkspaceFile = async () => ({ created: true, bytesWritten: 0 }) as never;
    expect(
      registerRunLiveFileWrite({
        runId: 'r1',
        config: undefined,
        codeExecutionContext: attachedContext,
        writeWorkspaceFile,
      }),
    ).toBe(false);
    expect(
      registerRunLiveFileWrite({
        runId: 'r4',
        config: { agentIds: [CODER] },
        codeExecutionContext: attachedContext,
        writeWorkspaceFile: undefined,
      }),
    ).toBe(false);
  });

  it('registers nothing when a content filter must read files first', () => {
    const req = { config: { filters: { files: { pii: { uninspectable: 'block' } } } } } as never;
    const registered = registerRunLiveFileWrite({
      runId: 'r5',
      config: { agentIds: [CODER] },
      codeExecutionContext: attachedContext,
      writeWorkspaceFile: async () => ({ created: true, bytesWritten: 0 }) as never,
      req,
    });
    expect(registered).toBe(false);
  });
});

describe('live file write approval (review of 27/12)', () => {
  const flush = () => new Promise((resolve) => setImmediate(resolve));

  function register(runId: string, calls: Record<string, unknown>[]) {
    registerRunLiveFileWrite({
      runId,
      config: { agentIds: [CODER] },
      codeExecutionContext: undefined,
      writeWorkspaceFile: recordingWrite(calls),
    });
    noteLiveFileWriteAgentContext(runId, CODER, attachedContext);
  }

  it('writes no preview while nothing said the run allows file writes', async () => {
    const calls: Record<string, unknown>[] = [];
    register('run_gate_none', calls);
    for (const update of updates('run_gate_none', 'call_gn'))
      observeLiveFileWrite('run_gate_none', update);
    await settleLiveFileWrite('call_gn');
    expect(calls).toEqual([]);
  });

  it('asks the run at each preview, so a mode narrowed mid-call stops the previews', async () => {
    const calls: Record<string, unknown>[] = [];
    register('run_gate_switch', calls);
    const asked: string[] = [];
    let allowed = true;
    noteLiveFileWriteApproval('run_gate_switch', async (request) => {
      asked.push(`${request.agentId}:${request.filePath}`);
      return allowed;
    });
    const [step, first, second] = updates('run_gate_switch', 'call_gs', undefined, [45]);
    observeLiveFileWrite('run_gate_switch', step);
    observeLiveFileWrite('run_gate_switch', first);
    await flush();
    allowed = false;
    observeLiveFileWrite('run_gate_switch', second);
    await settleLiveFileWrite('call_gs');
    expect(asked.length).toBeGreaterThan(1);
    expect(asked[0]).toBe(`${CODER}:hello.gd`);
    expect(calls.length).toBe(asked.length - 1);
  });

  it('writes each child to the workspace of its own run, two children of one agent included', async () => {
    const calls: Record<string, unknown>[] = [];
    registerRunLiveFileWrite({
      runId: 'run_two',
      config: { agentIds: [CODER] },
      codeExecutionContext: undefined,
      writeWorkspaceFile: recordingWrite(calls),
    });
    noteLiveFileWriteApproval('run_two', async () => true);
    const workspace = (workspaceId: string) =>
      ({
        ...attachedContext,
        codeWorkspace: { ...attachedContext.codeWorkspace!, workspaceId },
      }) as CodeExecutionContext;
    noteLiveFileWriteAgentContext('run_two', CODER, workspace('first'), 'child_1');
    noteLiveFileWriteAgentContext('run_two', CODER, workspace('second'), 'child_2');
    for (const update of updates('run_two', 'call_c1', 'child_1'))
      observeLiveFileWrite('run_two', update);
    await settleLiveFileWrite('call_c1');
    expect(calls[calls.length - 1]).toMatchObject({ workspace_id: 'first' });
  });
});

describe('createLiveFileWriteApproval', () => {
  const settings = (fileWrite: 'ask' | 'allow') =>
    new Map([
      [
        CODER,
        {
          configSchema: {
            permissions: {
              fileWrite: { default: fileWrite, allowed: ['ask', 'allow', 'deny'] },
            },
          },
        } as never,
      ],
    ]);
  const request = { agentId: CODER, filePath: 'scripts/a.gd' };

  it('allows a preview only where the machine allows the write without asking', async () => {
    const asking = createLiveFileWriteApproval({
      machineHook: createAttachedCodeEnvironmentPolicyHook(new Set([CODER]), settings('ask')),
      approvalHooks: [],
    });
    await expect(asking(request)).resolves.toBe(false);
    const allowing = createLiveFileWriteApproval({
      machineHook: createAttachedCodeEnvironmentPolicyHook(new Set([CODER]), settings('allow')),
      approvalHooks: [],
    });
    await expect(allowing(request)).resolves.toBe(true);
    await expect(allowing({ ...request, agentId: 'agent_other' })).resolves.toBe(false);
  });

  it('allows none without a machine hook, nor when the run reads the mode as ask', async () => {
    await expect(
      createLiveFileWriteApproval({ machineHook: undefined, approvalHooks: [] })(request),
    ).resolves.toBe(false);
    const askMode = createLiveFileWriteApproval({
      machineHook: createAttachedCodeEnvironmentPolicyHook(
        new Set([CODER]),
        settings('ask'),
        'fullAccess',
        true,
        async () => 'ask',
      ),
      approvalHooks: [],
    });
    await expect(askMode(request)).resolves.toBe(false);
  });

  it('allows none while a tool approval hook can see create_file for that agent, or the policy asks', async () => {
    const machineHook = createAttachedCodeEnvironmentPolicyHook(
      new Set([CODER]),
      settings('allow'),
    );
    const hook: HookCallback<'PreToolUse'> = async () => ({});
    await expect(
      createLiveFileWriteApproval({ machineHook, approvalHooks: [{ hook }] })(request),
    ).resolves.toBe(false);
    await expect(
      createLiveFileWriteApproval({
        machineHook,
        approvalHooks: [{ hook, matcher: '^bash_tool$' }],
      })(request),
    ).resolves.toBe(true);
    await expect(
      createLiveFileWriteApproval({
        machineHook,
        approvalHooks: [{ hook, matcher: '^create_file$', agentIds: new Set(['agent_other']) }],
      })(request),
    ).resolves.toBe(true);
    await expect(
      createLiveFileWriteApproval({
        machineHook,
        approvalHooks: [],
        policyHook: async () => ({ decision: 'ask' }),
      })(request),
    ).resolves.toBe(false);
  });
});

describe('createLiveFileWriteApproval, second review of 27/12', () => {
  const settings = new Map([
    [
      CODER,
      {
        configSchema: {
          permissions: { fileWrite: { default: 'allow', allowed: ['ask', 'allow', 'deny'] } },
        },
      } as never,
    ],
  ]);
  const machineHook = createAttachedCodeEnvironmentPolicyHook(new Set([CODER]), settings);
  const request = { agentId: CODER, filePath: 'scripts/a.gd' };

  it('allows none in a run under a grant, whose policy may ask or deny create_file', async () => {
    await expect(
      createLiveFileWriteApproval({ machineHook, approvalHooks: [], delegated: true })(request),
    ).resolves.toBe(false);
    await expect(
      createLiveFileWriteApproval({ machineHook, approvalHooks: [], delegated: false })(request),
    ).resolves.toBe(true);
  });

  it('allows none while plugin hooks are installed, read at each preview', async () => {
    let installed = false;
    const approval = createLiveFileWriteApproval({
      machineHook,
      approvalHooks: [],
      pluginHooks: () => installed,
    });
    await expect(approval(request)).resolves.toBe(true);
    installed = true;
    await expect(approval(request)).resolves.toBe(false);
  });

  it('allows none while a hook for that agent has a matcher that does not compile', async () => {
    const hook: HookCallback<'PreToolUse'> = async () => ({});
    await expect(
      createLiveFileWriteApproval({ machineHook, approvalHooks: [{ hook, matcher: '(' }] })(
        request,
      ),
    ).resolves.toBe(false);
  });
});

describe('createLiveFileWriteApproval, third review of 27/12', () => {
  const settings = new Map([
    [
      CODER,
      {
        configSchema: {
          permissions: { fileWrite: { default: 'allow', allowed: ['ask', 'allow', 'deny'] } },
        },
      } as never,
    ],
  ]);
  const machineHook = createAttachedCodeEnvironmentPolicyHook(new Set([CODER]), settings);
  const request = { agentId: CODER, filePath: 'scripts/a.gd' };

  it('allows none when the agent asks for create_file, or remembers approvals for it', async () => {
    for (const mode of ['ask', 'chat', 'always'] as const) {
      await expect(
        createLiveFileWriteApproval({
          machineHook,
          approvalHooks: [],
          agentApprovalMode: () => mode,
        })(request),
      ).resolves.toBe(false);
    }
    for (const mode of ['allow', undefined] as const) {
      await expect(
        createLiveFileWriteApproval({
          machineHook,
          approvalHooks: [],
          agentApprovalMode: () => mode,
        })(request),
      ).resolves.toBe(true);
    }
  });
});
