import { createHash } from 'node:crypto';
import type { HookCallback } from '@librechat/agents';
import type { CodeExecutionContext } from '~/agents/execution';
import {
  canDispatchWorkspaceRequest,
  monitorProviderLease,
  withDetachedWorkspaceDispatch,
} from '~/stream/internal/providerLease';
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

describe('edit_file previews, gate and target (27/12)', () => {
  const settings = (fileWrite: 'ask' | 'allow') =>
    new Map([
      [
        CODER,
        {
          configSchema: {
            permissions: { fileWrite: { default: fileWrite, allowed: ['ask', 'allow', 'deny'] } },
          },
        } as never,
      ],
    ]);
  const request = { agentId: CODER, filePath: 'scripts/a.gd', toolName: 'edit_file' as const };

  it('closes on ask, on a hook that can see edit_file, on the agent mode of edit_file, under a grant and with plugin hooks', async () => {
    const allow = createAttachedCodeEnvironmentPolicyHook(new Set([CODER]), settings('allow'));
    const ask = createAttachedCodeEnvironmentPolicyHook(new Set([CODER]), settings('ask'));
    const gate = (input: Partial<Parameters<typeof createLiveFileWriteApproval>[0]>) =>
      createLiveFileWriteApproval({ machineHook: allow, approvalHooks: [], ...input })(request);
    await expect(gate({ machineHook: ask })).resolves.toBe(false);
    await expect(gate({})).resolves.toBe(true);
    await expect(
      gate({
        policyHook: async (input) => (input.toolName === 'edit_file' ? { decision: 'ask' } : {}),
      }),
    ).resolves.toBe(false);
    await expect(
      gate({
        policyHook: async (input) => (input.toolName === 'edit_file' ? { decision: 'deny' } : {}),
      }),
    ).resolves.toBe(false);
    const hook: HookCallback<'PreToolUse'> = async () => ({});
    await expect(gate({ approvalHooks: [{ hook, matcher: '^edit_file$' }] })).resolves.toBe(false);
    const byMode = createLiveFileWriteApproval({
      machineHook: allow,
      approvalHooks: [],
      agentApprovalMode: (_agentId, toolName) => (toolName === 'edit_file' ? 'ask' : 'allow'),
    });
    await expect(byMode(request)).resolves.toBe(false);
    await expect(byMode({ ...request, toolName: 'create_file' })).resolves.toBe(true);
    await expect(gate({ delegated: true })).resolves.toBe(false);
    await expect(gate({ pluginHooks: () => true })).resolves.toBe(false);
  });

  const original = `extends Node\n${Array.from({ length: 20 }, (_, i) => `var v${i} = ${i}`).join('\n')}\n`;
  const oldText = 'var v5 = 5\nvar v6 = 6';
  const newText = 'var v5 = 50\nvar v6 = 60\nvar v7b = 70';
  const editArgs = JSON.stringify({
    path: 'workspace/hello.gd',
    edits: [{ old_text: oldText, new_text: newText }],
  });
  function editUpdates(runId: string, callId: string) {
    const step = `${runId}_step`;
    const cuts = [0, 30, 60, 75, 90, 100, editArgs.length];
    return [
      {
        phase: 'run_step',
        subagentAgentId: CODER,
        data: { id: step, stepDetails: { tool_calls: [{ id: callId, name: 'edit_file' }] } },
      },
      ...cuts.slice(1).map((end, index) => ({
        phase: 'run_step_delta',
        subagentAgentId: CODER,
        data: {
          id: step,
          delta: {
            tool_calls: [
              index === 0
                ? { id: callId, name: 'edit_file', args: editArgs.slice(0, end), index: 0 }
                : { args: editArgs.slice(cuts[index], end), index: 0 },
            ],
          },
        },
      })),
    ];
  }
  const editContext = {
    ...attachedContext,
    codeWorkspace: {
      ...attachedContext.codeWorkspace!,
      operations: ['read_file', 'write_file', 'preview_edit', 'edit_file'],
    },
  } as CodeExecutionContext;
  const flush = () => new Promise((resolve) => setImmediate(resolve));

  function machine(strategy = 'exact') {
    const writes: Record<string, unknown>[] = [];
    const previews: Record<string, unknown>[] = [];
    const restores: Record<string, unknown>[] = [];
    type PreviewParams = Record<string, unknown> & {
      edits: { oldText: string; newText: string }[];
    };
    return {
      writes,
      previews,
      restores,
      writeWorkspaceFile: recordingWrite(writes),
      editWorkspaceFile: async (params: Record<string, unknown>) => {
        restores.push(params);
        return { replacements: 1, bytesWritten: 0 } as never;
      },
      previewWorkspaceEdit: async (params: PreviewParams) => {
        previews.push(params);
        const [edit] = params.edits;
        if (original.split(edit.oldText).length !== 2) throw new Error('EDIT_CONFLICT');
        return {
          content: original.replace(edit.oldText, edit.newText),
          hasUtf8Bom: false,
          replacements: 1,
          matches: [{ strategy, occurrences: 1 }],
        } as never;
      },
    };
  }

  it('reads the base through an exact preview_edit, then writes the edit as it streams', async () => {
    const pc = machine();
    registerRunLiveFileWrite({
      runId: 'run_edit',
      config: { agentIds: [CODER] },
      codeExecutionContext: undefined,
      writeWorkspaceFile: pc.writeWorkspaceFile,
      previewWorkspaceEdit: pc.previewWorkspaceEdit,
      editWorkspaceFile: pc.editWorkspaceFile,
    });
    noteLiveFileWriteApproval('run_edit', async (asked) => asked.toolName === 'edit_file');
    noteLiveFileWriteAgentContext('run_edit', CODER, editContext);
    for (const update of editUpdates('run_edit', 'call_edit')) {
      observeLiveFileWrite('run_edit', update);
      await flush();
    }
    expect(pc.previews).toHaveLength(1);
    expect(pc.previews[0]).toMatchObject({
      file_path: 'hello.gd',
      edits: [{ oldText, newText: oldText }],
      workspace_id: 'projet',
    });
    expect(pc.previews[0]).not.toHaveProperty('matching');
    expect(pc.writes.length).toBeGreaterThan(1);
    expect(pc.writes[pc.writes.length - 1]).toMatchObject({
      file_path: 'hello.gd',
      overwrite: true,
      content: original.replace(oldText, newText),
    });
    const lastPreview = String(pc.writes[pc.writes.length - 1].content);
    const count = pc.writes.length;
    await expect(settleLiveFileWrite('call_edit')).resolves.toMatchObject({ restored: true });
    // Put back by an edit the machine applies only to the file of the last preview.
    expect(pc.writes).toHaveLength(count);
    expect(pc.restores).toHaveLength(1);
    expect(pc.restores[0]).toMatchObject({
      file_path: 'hello.gd',
      edits: [{ oldText: lastPreview, newText: original }],
      expected_base_sha256: createHash('sha256').update(lastPreview, 'utf8').digest('hex'),
      workspace_id: 'projet',
    });
    expect(pc.restores[0]).not.toHaveProperty('matching');
  });

  it('previews nothing from a base the machine matched otherwise than exactly', async () => {
    const pc = machine('whitespace');
    registerRunLiveFileWrite({
      runId: 'run_edit_loose',
      config: { agentIds: [CODER] },
      codeExecutionContext: undefined,
      writeWorkspaceFile: pc.writeWorkspaceFile,
      previewWorkspaceEdit: pc.previewWorkspaceEdit,
      editWorkspaceFile: pc.editWorkspaceFile,
    });
    noteLiveFileWriteApproval('run_edit_loose', async () => true);
    noteLiveFileWriteAgentContext('run_edit_loose', CODER, editContext);
    for (const update of editUpdates('run_edit_loose', 'call_edit_loose')) {
      observeLiveFileWrite('run_edit_loose', update);
      await flush();
    }
    expect(pc.previews).toHaveLength(1);
    expect(pc.writes).toEqual([]);
  });

  /** Streams an edit under a child's lease, ends the lease as `ending` says, then stops the child. */
  async function stopUnderLease(runId: string, ending: 'stopped' | 'lost to a successor') {
    const pc = machine();
    // The client refuses any request while the generation no longer owns its dispatch.
    const leased =
      <T extends (params: never) => Promise<unknown>>(call: T) =>
      async (params: Parameters<T>[0]) => {
        if (!canDispatchWorkspaceRequest()) throw new Error('generation_lease_unavailable');
        return call(params);
      };
    registerRunLiveFileWrite({
      runId,
      config: { agentIds: [CODER] },
      codeExecutionContext: undefined,
      writeWorkspaceFile: leased(pc.writeWorkspaceFile) as never,
      previewWorkspaceEdit: leased(pc.previewWorkspaceEdit) as never,
      editWorkspaceFile: leased(pc.editWorkspaceFile) as never,
    });
    noteLiveFileWriteApproval(runId, async () => true);
    noteLiveFileWriteAgentContext(runId, CODER, editContext);
    let owned = true;
    let lost = false;
    const lease = {
      canDispatch: () => owned,
      canDispatchDetached: () => owned,
      lost: () => lost,
    };
    const streamed = editUpdates(runId, `${runId}_call`);
    for (const update of streamed.slice(0, -1)) {
      withDetachedWorkspaceDispatch(lease, () => observeLiveFileWrite(runId, update));
      await flush();
    }
    expect(pc.writes.length).toBeGreaterThan(0);
    // The child's lease ends at once, then the SDK reports the error.
    owned = false;
    lost = ending === 'lost to a successor';
    withDetachedWorkspaceDispatch(lease, () =>
      observeLiveFileWrite(runId, { phase: 'error', subagentAgentId: CODER }),
    );
    for (let tick = 0; tick < 5; tick += 1) await flush();
    return pc;
  }

  it('puts the original back when a stopped child has lost its dispatch lease', async () => {
    const pc = await stopUnderLease('run_edit_stop', 'stopped');
    expect(pc.restores).toHaveLength(1);
    expect(pc.restores[0]).toMatchObject({ edits: [{ newText: original }] });
  });

  it('never puts the original back once a successor took the lease: its edit may equal the preview', async () => {
    const pc = await stopUnderLease('run_edit_successor', 'lost to a successor');
    expect(pc.restores).toEqual([]);
  });

  it('tells a lease lost to a successor from a stopped one', async () => {
    jest.useFakeTimers();
    try {
      const stopped = new AbortController();
      const stoppedLease = monitorProviderLease({
        ttlMs: 90,
        startedAt: performance.now(),
        signal: stopped.signal,
        renew: async () => true,
        lost: () => undefined,
      });
      stopped.abort();
      expect(stoppedLease.canDispatch()).toBe(false);
      expect(stoppedLease.lost()).toBe(false);
      const replacedLease = monitorProviderLease({
        ttlMs: 90,
        startedAt: performance.now(),
        signal: new AbortController().signal,
        renew: async () => false,
        lost: () => undefined,
      });
      await jest.advanceTimersByTimeAsync(40);
      expect(replacedLease.lost()).toBe(true);
      stoppedLease.stop();
      replacedLease.stop();
    } finally {
      jest.useRealTimers();
    }
  });

  it('neither reads nor writes when the gate is closed, nor without preview_edit', async () => {
    const pc = machine();
    for (const [runId, context, allowed] of [
      ['run_edit_ask', editContext, false],
      ['run_edit_no_preview', attachedContext, true],
    ] as const) {
      registerRunLiveFileWrite({
        runId,
        config: { agentIds: [CODER] },
        codeExecutionContext: undefined,
        writeWorkspaceFile: pc.writeWorkspaceFile,
        previewWorkspaceEdit: pc.previewWorkspaceEdit,
        editWorkspaceFile: pc.editWorkspaceFile,
      });
      noteLiveFileWriteApproval(runId, async () => allowed);
      noteLiveFileWriteAgentContext(runId, CODER, context);
      for (const update of editUpdates(runId, `${runId}_call`)) {
        observeLiveFileWrite(runId, update);
        await flush();
      }
      await settleLiveFileWrite(`${runId}_call`);
    }
    expect(pc.previews).toEqual([]);
    expect(pc.writes).toEqual([]);
  });
});
