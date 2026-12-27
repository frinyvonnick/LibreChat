/**
 * Fork (snotra) live-file-write: the real `edit_file` settles its previews before anything else,
 * and does not edit a file whose original could not be put back.
 */
import type {
  ToolCallRequest,
  ToolExecuteBatchRequest,
  ToolExecuteResult,
} from '@librechat/agents';
import type { CodeExecutionContext } from '~/agents/execution';
import type { ToolExecuteOptions } from '~/agents/handlers';
import {
  createLiveFileWriter,
  observeLiveFileWrite,
  registerLiveFileWriter,
} from './liveFileWrite';
import { createToolExecuteHandler } from '~/agents/handlers';

jest.mock('~/agents/prewarm', () => ({ markSandboxReady: jest.fn() }));

const CODER = 'agent_coder_leger';
const original = 'extends Node\nvar a = 1\nvar b = 2\n';

const attachedContext = {
  baseUrl: 'https://code.example.com',
  codeSessionKey: 'attached-session',
  executionProfile: 'stateful',
  statefulSessions: true,
  environmentType: 'attached',
  environmentId: 'personal-machine',
  codeWorkspace: {
    environmentId: 'personal-machine',
    workspaceId: 'project-a',
    operations: ['read_file', 'write_file', 'preview_edit', 'edit_file'],
  },
} as unknown as CodeExecutionContext;

function handlerWith(editWorkspaceFile: ToolExecuteOptions['editWorkspaceFile']) {
  const loadTools: ToolExecuteOptions['loadTools'] = jest.fn(async () => ({
    loadedTools: [],
    configurable: {
      req: { user: { id: 'user-1' }, config: {} },
      codeEnvAvailable: true,
      accessibleSkillIds: [],
      skillAuthoringAvailable: false,
      fileAuthoringToolNames: new Set(['create_file', 'edit_file']),
      codeExecutionContext: attachedContext,
    },
  })) as never;
  return createToolExecuteHandler({ loadTools, editWorkspaceFile });
}

function invoke(handler: ReturnType<typeof createToolExecuteHandler>, call: ToolCallRequest) {
  return new Promise<ToolExecuteResult[]>((resolve, reject) => {
    handler.handle('on_tool_execute', {
      toolCalls: [call],
      resolve,
      reject,
    } as unknown as ToolExecuteBatchRequest);
  });
}

/** Streams a previewed edit of `a.gd` under `runId` and call `callId`; returns the file map. */
async function previewedEdit(runId: string, callId: string, restore: () => Promise<boolean>) {
  const files = new Map([['a.gd', original]]);
  registerLiveFileWriter(
    runId,
    createLiveFileWriter({
      agentIds: [CODER],
      target: async (request) => {
        files.set(request.filePath, request.content);
        return { created: false };
      },
      readEditBase: async () => files.get('a.gd'),
      restoreEdit: async (request) => {
        if (!(await restore())) return false;
        files.set(request.filePath, request.original);
        return true;
      },
    }),
  );
  const args =
    '{"path":"workspace/a.gd","edits":[{"old_text":"var a = 1","new_text":"var a = 10\\nvar c';
  const step = `${runId}_step`;
  observeLiveFileWrite(runId, {
    phase: 'run_step',
    subagentAgentId: CODER,
    data: { id: step, stepDetails: { tool_calls: [{ id: callId, name: 'edit_file' }] } },
  });
  for (const [index, piece] of [args.slice(0, 50), args.slice(50, 80), args.slice(80)].entries()) {
    observeLiveFileWrite(runId, {
      phase: 'run_step_delta',
      subagentAgentId: CODER,
      data: {
        id: step,
        delta: {
          tool_calls: [
            index === 0 ? { id: callId, name: 'edit_file', args: piece } : { args: piece },
          ],
        },
      },
    });
    await new Promise((resolve) => setImmediate(resolve));
  }
  await new Promise((resolve) => setImmediate(resolve));
  expect(files.get('a.gd')).not.toBe(original);
  return files;
}

describe('the real edit_file and its previews (27/12)', () => {
  it('settles before its own checks, so a refused edit leaves the file as it was', async () => {
    const files = await previewedEdit('run_h1', 'call_h1', async () => true);
    const editWorkspaceFile = jest.fn();
    const [result] = await invoke(handlerWith(editWorkspaceFile), {
      id: 'call_h1',
      name: 'edit_file',
      args: {
        path: 'workspace/a.gd',
        edits: [{ old_text: 'var a = 1', new_text: 'x', replace_all: 'maybe' }],
      },
    } as ToolCallRequest);
    expect(result.status).toBe('error');
    expect(editWorkspaceFile).not.toHaveBeenCalled();
    expect(files.get('a.gd')).toBe(original);
  });

  it('tells the model to read the file again, and edits nothing, when the original could not be put back', async () => {
    await previewedEdit('run_h2', 'call_h2', async () => false);
    const editWorkspaceFile = jest.fn();
    const [result] = await invoke(handlerWith(editWorkspaceFile), {
      id: 'call_h2',
      name: 'edit_file',
      args: { path: 'workspace/a.gd', edits: [{ old_text: 'var a = 1', new_text: 'var a = 10' }] },
    } as ToolCallRequest);
    expect(result.status).toBe('error');
    expect(result.errorMessage).toMatch(/changed.*read it again/i);
    expect(editWorkspaceFile).not.toHaveBeenCalled();
  });
});
