/**
 * Fork (snotra) live-file-write: a background child cannot show an approval card, so a parent's
 * background launch of a listed agent runs in the foreground whenever that agent's file writes
 * would be asked about (recette du 27/12, mode « demander »).
 */
import { HookRegistry, executeHooks } from '@librechat/agents';
import type { PostToolUseHookInput, PreToolUseHookInput } from '@librechat/agents';
import type { LiveFileWriteApproval } from './liveFileWriteApproval';
import {
  createLiveFileWriteForegroundHook,
  registerLiveFileWriteForeground,
} from './liveFileWriteForeground';
import { STOPPED_TASK_FILES_NOTE } from './stoppedTaskFiles';

const CODER = 'agent_coder_leger';
const OTHER = 'agent_other';

function launch(args: Record<string, unknown>): PreToolUseHookInput {
  return {
    hook_event_name: 'PreToolUse',
    runId: 'run-1',
    executingAgentId: 'agent_snotra',
    toolName: 'subagent',
    toolInput: args,
    toolUseId: 'call-1',
  } as PreToolUseHookInput;
}

const signal = new AbortController().signal;
const allowAll: LiveFileWriteApproval = async () => true;
const askAll: LiveFileWriteApproval = async () => false;

function hookWith(approval: LiveFileWriteApproval | undefined) {
  return createLiveFileWriteForegroundHook({ agentIds: [CODER], approval: () => approval });
}

describe('createLiveFileWriteForegroundHook', () => {
  it('runs a background launch of a listed agent in the foreground when its writes would ask', async () => {
    const result = await hookWith(askAll)(
      launch({
        subagent_type: CODER,
        description: 'Write x.gd',
        run_in_background: true,
        workspace: 'projet',
      }),
      signal,
    );
    expect(result?.updatedInput).toEqual({
      subagent_type: CODER,
      description: 'Write x.gd',
      workspace: 'projet',
    });
    expect(result?.additionalContext).toMatch(/foreground/);
  });

  it('drops the thread continuation, which only a background launch may carry', async () => {
    const result = await hookWith(askAll)(
      launch({
        subagent_type: CODER,
        description: 'Fix x.gd',
        run_in_background: true,
        subagent_thread_id: 'thread-1',
      }),
      signal,
    );
    expect(result?.updatedInput).toEqual({ subagent_type: CODER, description: 'Fix x.gd' });
  });

  it('asks about both create_file and edit_file, and goes to the foreground when either would ask', async () => {
    const asked: string[] = [];
    const editAsks: LiveFileWriteApproval = async ({ agentId, toolName }) => {
      asked.push(`${agentId}:${toolName}`);
      return toolName !== 'edit_file';
    };
    const result = await hookWith(editAsks)(
      launch({ subagent_type: CODER, description: 'x', run_in_background: true }),
      signal,
    );
    expect(asked).toEqual([`${CODER}:create_file`, `${CODER}:edit_file`]);
    expect(result?.updatedInput).toEqual({ subagent_type: CODER, description: 'x' });
  });

  it('leaves the launch in the background when the agent may write without asking', async () => {
    const args = {
      subagent_type: CODER,
      description: 'x',
      run_in_background: true,
      subagent_thread_id: 't',
    };
    expect(await hookWith(allowAll)(launch(args), signal)).toEqual({ updatedInput: args });
  });

  it('runs a foreground launch of a listed agent in the background when its writes do not ask', async () => {
    const result = await hookWith(allowAll)(
      launch({ subagent_type: CODER, description: 'x', subagent_thread_id: 't' }),
      signal,
    );
    expect(result).toEqual({
      updatedInput: {
        subagent_type: CODER,
        description: 'x',
        subagent_thread_id: 't',
        run_in_background: true,
      },
    });
  });

  it('leaves other agents and other tools alone', async () => {
    const hook = hookWith(askAll);
    expect(
      await hook(
        launch({ subagent_type: OTHER, description: 'x', run_in_background: true }),
        signal,
      ),
    ).toEqual({});
    expect(
      await hook(
        { ...launch({ subagent_type: CODER, run_in_background: true }), toolName: 'create_file' },
        signal,
      ),
    ).toEqual({});
  });

  it('goes to the foreground when the run left no approval, or when reading it fails', async () => {
    const args = { subagent_type: CODER, description: 'x', run_in_background: true };
    const failing: LiveFileWriteApproval = async () => {
      throw new Error('mode unreadable');
    };
    expect((await hookWith(undefined)(launch(args), signal))?.updatedInput).toEqual({
      subagent_type: CODER,
      description: 'x',
    });
    expect((await hookWith(failing)(launch(args), signal))?.updatedInput).toEqual({
      subagent_type: CODER,
      description: 'x',
    });
  });

  it('states the final input of a foreground launch that would ask, so no other hook can send it to the background', async () => {
    const args = { subagent_type: CODER, description: 'x', workspace: 'projet' };
    expect(await hookWith(askAll)(launch(args), signal)).toEqual({ updatedInput: args });
  });

  it('wins over a hook registered before it that forces the background (librechat.yaml hooks are)', async () => {
    const registry = new HookRegistry();
    registry.register('PreToolUse', {
      pattern: '^subagent$',
      hooks: [
        async ({ toolInput }) => ({
          decision: 'allow',
          updatedInput: { ...toolInput, run_in_background: true },
        }),
      ],
    });
    // A run that left no approval: its writes ask.
    registerLiveFileWriteForeground(registry, { agentIds: [CODER] }, 'run-without-approval');
    const result = await executeHooks({
      registry,
      input: launch({ subagent_type: CODER, description: 'x' }),
      matchQuery: 'subagent',
    });
    expect(result.updatedInput).toEqual({ subagent_type: CODER, description: 'x' });
  });

  it('tells the parent the session starts fresh when it drops the thread continuation', async () => {
    const result = await hookWith(askAll)(
      launch({
        subagent_type: CODER,
        description: 'Fix x.gd',
        run_in_background: true,
        subagent_thread_id: 'thread-1',
      }),
      signal,
    );
    expect(result?.additionalContext).toMatch(/fresh session/);
    expect(result?.additionalContext).toMatch(/file path and its current state/);
    const plain = await hookWith(askAll)(
      launch({ subagent_type: CODER, description: 'x', run_in_background: true }),
      signal,
    );
    expect(plain?.additionalContext).not.toMatch(/fresh session/);
  });
});

describe('a listed agent that fails in the foreground (fork snotra)', () => {
  function finished(subagentType: string, toolOutput: unknown): PostToolUseHookInput {
    return {
      hook_event_name: 'PostToolUse',
      runId: 'run-1',
      toolName: 'subagent',
      toolInput: { subagent_type: subagentType, description: 'x' },
      toolOutput,
      toolUseId: 'call-1',
    } as PostToolUseHookInput;
  }

  async function contextsAfter(input: Parameters<typeof executeHooks>[0]['input']) {
    const registry = new HookRegistry();
    registerLiveFileWriteForeground(registry, { agentIds: [CODER] }, 'run-1');
    const result = await executeHooks({ registry, input, matchQuery: 'subagent' });
    return result.additionalContexts;
  }

  it('tells the parent the files stay as the failure left them', async () => {
    expect(await contextsAfter(finished(CODER, 'Subagent error: provider down'))).toEqual([
      STOPPED_TASK_FILES_NOTE,
    ]);
    expect(
      await contextsAfter(finished(CODER, [{ type: 'text', text: 'Subagent error: cut' }])),
    ).toEqual([STOPPED_TASK_FILES_NOTE]);
    expect(
      await contextsAfter({
        hook_event_name: 'PostToolUseFailure',
        runId: 'run-1',
        toolName: 'subagent',
        toolInput: { subagent_type: CODER, description: 'x' },
        toolUseId: 'call-1',
        error: 'stream limit',
      } as never),
    ).toEqual([STOPPED_TASK_FILES_NOTE]);
  });

  it('says nothing for a success, nor for an agent the setting does not list', async () => {
    expect(await contextsAfter(finished(CODER, 'Wrote x.gd.'))).toEqual([]);
    expect(await contextsAfter(finished(OTHER, 'Subagent error: provider down'))).toEqual([]);
  });
});
