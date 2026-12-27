import type { CodeExecutionContext } from '~/agents/execution';
import { noteLiveFileWriteAgentContext, registerRunLiveFileWrite } from './liveFileWriteTarget';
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

function updates(runId: string, callId: string) {
  const args = JSON.stringify({ path: 'workspace/hello.gd', content: 'extends Node\n' });
  return [
    {
      phase: 'run_step',
      subagentAgentId: CODER,
      data: {
        id: `${runId}_step`,
        stepDetails: { tool_calls: [{ id: callId, name: 'create_file' }] },
      },
    },
    {
      phase: 'run_step_delta',
      subagentAgentId: CODER,
      data: {
        id: `${runId}_step`,
        delta: {
          tool_calls: [{ id: callId, name: 'create_file', args: args.slice(0, 40), index: 0 }],
        },
      },
    },
    {
      phase: 'run_step_delta',
      subagentAgentId: CODER,
      data: { id: `${runId}_step`, delta: { tool_calls: [{ args: args.slice(40), index: 0 }] } },
    },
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
