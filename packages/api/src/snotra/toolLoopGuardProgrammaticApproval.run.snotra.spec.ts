/**
 * Fork (snotra) tool-loop-guard and programmatic-tool-approval wrap the same `ON_TOOL_EXECUTE`
 * handler in `createRun`. Both must hold together: a script tool reaches the bridge with the
 * turn's hooks, and the same script call repeated with the same result is still answered by the
 * guard without running, so without asking the approval hooks again.
 */
import { tool } from '@langchain/core/tools';
import { HumanMessage } from '@librechat/agents/langchain/messages';
import { Run, Providers, GraphEvents, HookRegistry, executeTools } from '@librechat/agents';
import type {
  EventHandler,
  ProgrammaticHookContext,
  ToolExecuteBatchRequest,
  ToolExecuteResult,
  ToolMap,
} from '@librechat/agents';
import type { ToolExecuteOptions } from '~/agents/handlers';
import { withProgrammaticToolApproval } from './programmaticToolApproval';
import { createToolExecuteHandler } from '~/agents/handlers';
import { withToolLoopGuard } from './toolLoopGuard';
import { createRun } from '~/agents/run';

jest.mock('~/agents/prewarm', () => ({ markSandboxReady: jest.fn() }));

const SCRIPT_TOOL = 'run_tools_with_bash';
const GUARDED_TOOL = 'delete_agent';
/** Default `identicalResultsBeforeRedirect` is two: the third identical call is redirected. */
const FIRST_REDIRECTED_CALL = 3;
/** Default `identicalCallsBeforeStop` is five: the sixth identical call stops the run. */
const STOPPING_CALL = 6;

async function handedToolHandler(scriptTool: ReturnType<typeof tool>): Promise<EventHandler> {
  const loadTools: ToolExecuteOptions['loadTools'] = jest.fn(async () => ({
    loadedTools: [scriptTool],
    configurable: { req: { user: { id: 'user-1' }, config: {} }, toolRegistry: new Map() },
  })) as never;
  let handed: EventHandler | undefined;
  const spy = jest.spyOn(Run, 'create').mockImplementation(async (config) => {
    handed = (config.customHandlers as Record<string, EventHandler>)[GraphEvents.ON_TOOL_EXECUTE];
    return {} as Awaited<ReturnType<typeof Run.create>>;
  });
  await createRun({
    runId: 'run',
    signal: new AbortController().signal,
    messages: [new HumanMessage('hi')],
    tokenCounter: () => 1,
    customHandlers: { [GraphEvents.ON_TOOL_EXECUTE]: createToolExecuteHandler({ loadTools }) },
    agents: [
      {
        id: 'a',
        name: 'a',
        description: '',
        created_at: 0,
        avatar: null,
        provider: Providers.OPENAI,
        endpoint: Providers.OPENAI,
        model: 'gpt-4o',
        model_parameters: { model: 'gpt-4o' },
      } as never,
    ],
  } as never);
  spy.mockRestore();
  if (handed == null) throw new Error('createRun handed no tool handler');
  return handed;
}

/** One outer script call; a handler that throws fails the test instead of leaving it hanging. */
async function callScript(handler: EventHandler, call: number): Promise<ToolExecuteResult> {
  const batch = await new Promise<ToolExecuteResult[]>((resolve, reject) => {
    Promise.resolve(
      handler.handle('on_tool_execute', {
        toolCalls: [{ id: `outer_${call}`, name: SCRIPT_TOOL, args: { code: 'x' } }],
        resolve,
        reject,
      } as unknown as ToolExecuteBatchRequest),
    ).catch(reject);
  });
  return batch[0];
}

/** The sandbox asks for `delete_agent`: the script tool hands the call to the SDK's bridge. */
function bridgedScriptTool() {
  return tool(
    async (_input, config) => {
      const injected = (
        config as { toolCall?: { toolMap?: ToolMap; hookContext?: ProgrammaticHookContext } }
      ).toolCall;
      const results = await executeTools(
        [{ id: 'call_1', name: GUARDED_TOOL, input: { agent_id: 'agent_1' } }],
        injected?.toolMap ?? new Map(),
        SCRIPT_TOOL as never,
        injected?.hookContext,
      );
      return JSON.stringify(results);
    },
    {
      name: SCRIPT_TOOL,
      description: 'script',
      schema: { type: 'object', properties: { code: { type: 'string' } } },
    },
  );
}

/** The two wrappers composed as `createRun` composes them: approval inside, guard outside. */
function composedAsInRun(guarded: jest.Mock, hooks: HookRegistry): EventHandler {
  const guardedTool = tool(async () => guarded(), {
    name: GUARDED_TOOL,
    description: 'guarded',
    schema: { type: 'object', properties: { agent_id: { type: 'string' } } },
  });
  const loadTools: ToolExecuteOptions['loadTools'] = jest.fn(async () => ({
    loadedTools: [bridgedScriptTool(), guardedTool],
    configurable: {
      req: { user: { id: 'user-1' }, config: {} },
      toolRegistry: new Map([
        [GUARDED_TOOL, { name: GUARDED_TOOL, allowed_callers: ['direct', 'code_execution'] }],
      ]),
    },
  })) as never;
  const handlers = withToolLoopGuard(
    {
      [GraphEvents.ON_TOOL_EXECUTE]: withProgrammaticToolApproval(
        createToolExecuteHandler({ loadTools }),
        hooks,
      ),
    },
    { hooks, runId: 'run', appConfig: null },
  );
  return handlers?.[GraphEvents.ON_TOOL_EXECUTE] as EventHandler;
}

/** A policy that counts every approval request for `delete_agent`, and allows or denies it. */
function countingPolicy(decision: 'allow' | 'deny') {
  const hooks = new HookRegistry();
  const requests: string[] = [];
  hooks.register('PreToolUse', {
    hooks: [
      async (input) => {
        if (input.toolName !== GUARDED_TOOL) return {};
        requests.push(input.toolName);
        return decision === 'deny' ? { decision } : {};
      },
    ],
  });
  return { hooks, requests };
}

describe('tool-loop-guard and programmatic-tool-approval together (fork snotra)', () => {
  it('passes the hooks to every script call it runs, and redirects the repeated one', async () => {
    const registries: unknown[] = [];
    const scriptTool = tool(
      async (_input, config) => {
        registries.push(
          (config as { toolCall?: { hookContext?: { registry?: unknown } } }).toolCall?.hookContext
            ?.registry,
        );
        return 'same output';
      },
      {
        name: SCRIPT_TOOL,
        description: 'script',
        schema: { type: 'object', properties: { code: { type: 'string' } } },
      },
    );
    const handed = await handedToolHandler(scriptTool);

    const results: ToolExecuteResult[] = [];
    for (let call = 1; call <= FIRST_REDIRECTED_CALL; call++) {
      results.push(await callScript(handed, call));
    }

    expect(registries).toHaveLength(FIRST_REDIRECTED_CALL - 1);
    for (const registry of registries) {
      expect(registry).toBeDefined();
    }
    expect(String(results[FIRST_REDIRECTED_CALL - 1].content)).toContain('Not run');
  });

  it('cuts the repeated call before any approval request', async () => {
    const guarded = jest.fn(async () => 'deleted');
    const { hooks, requests } = countingPolicy('allow');
    const handler = composedAsInRun(guarded, hooks);

    const results: ToolExecuteResult[] = [];
    for (let call = 1; call <= FIRST_REDIRECTED_CALL; call++) {
      results.push(await callScript(handler, call));
    }

    expect(requests).toHaveLength(FIRST_REDIRECTED_CALL - 1);
    expect(guarded).toHaveBeenCalledTimes(FIRST_REDIRECTED_CALL - 1);
    expect(String(results[FIRST_REDIRECTED_CALL - 1].content)).toContain('Not run');
  });

  it('counts a refused script call as a repeated result, then stops the run', async () => {
    const guarded = jest.fn(async () => 'deleted');
    const { hooks, requests } = countingPolicy('deny');
    const handler = composedAsInRun(guarded, hooks);

    const results: ToolExecuteResult[] = [];
    for (let call = 1; call <= STOPPING_CALL; call++) {
      results.push(await callScript(handler, call));
    }

    expect(guarded).not.toHaveBeenCalled();
    expect(requests).toHaveLength(FIRST_REDIRECTED_CALL - 1);
    expect(String(results[0].content)).toContain('denied');
    for (const result of results.slice(FIRST_REDIRECTED_CALL - 1, STOPPING_CALL - 1)) {
      expect(String(result.content)).toContain('Not run');
    }
    expect(results[STOPPING_CALL - 1].status).toBe('error');
    expect(results[STOPPING_CALL - 1].errorMessage).toContain('Run stopped');
  });
});
