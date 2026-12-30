/**
 * Fork (snotra) programmatic-tool-approval: a tool a script calls through `run_tools_with_bash`
 * passes the turn's approval hooks, as a direct call does. A tool in `ask` is refused, never run.
 */
import { tool } from '@langchain/core/tools';
import { HookRegistry, executeTools } from '@librechat/agents';
import type {
  ProgrammaticHookContext,
  ToolExecuteBatchRequest,
  ToolExecuteResult,
  ToolMap,
} from '@librechat/agents';
import type { ToolExecuteOptions } from '~/agents/handlers';
import { withProgrammaticToolApproval } from './programmaticToolApproval';
import { createToolExecuteHandler } from '~/agents/handlers';

jest.mock('~/agents/prewarm', () => ({ markSandboxReady: jest.fn() }));

const GUARDED_TOOL = 'delete_agent';
const SCRIPT_TOOL = 'run_tools_with_bash';

/** The sandbox asked for `delete_agent`: the script tool hands the call to the SDK's bridge. */
function scriptTool() {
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

function handlerWith(guarded: jest.Mock) {
  const guardedTool = tool(async () => guarded(), {
    name: GUARDED_TOOL,
    description: 'guarded',
    schema: { type: 'object', properties: { agent_id: { type: 'string' } } },
  });
  const loadTools: ToolExecuteOptions['loadTools'] = jest.fn(async () => ({
    loadedTools: [scriptTool(), guardedTool],
    configurable: {
      req: { user: { id: 'user-1' }, config: {} },
      toolRegistry: new Map([
        [GUARDED_TOOL, { name: GUARDED_TOOL, allowed_callers: ['direct', 'code_execution'] }],
      ]),
    },
  })) as never;
  return createToolExecuteHandler({ loadTools });
}

function decide(toolName: string, decision: 'ask' | 'deny'): HookRegistry {
  const registry = new HookRegistry();
  registry.register('PreToolUse', {
    hooks: [async (input) => (input.toolName === toolName ? { decision } : {})],
  });
  return registry;
}

function runScript(handler: ReturnType<typeof createToolExecuteHandler>) {
  return new Promise<ToolExecuteResult[]>((resolve, reject) => {
    handler.handle('on_tool_execute', {
      toolCalls: [{ id: 'outer_1', name: SCRIPT_TOOL, args: { code: `${GUARDED_TOOL} '{}'` } }],
      resolve,
      reject,
    } as unknown as ToolExecuteBatchRequest);
  });
}

describe('a script calls a tool through run_tools_with_bash', () => {
  it('refuses a tool in ask without running it', async () => {
    const guarded = jest.fn(async () => 'deleted');
    const handler = withProgrammaticToolApproval(handlerWith(guarded), decide(GUARDED_TOOL, 'ask'));

    const [result] = await runScript(handler);

    expect(guarded).not.toHaveBeenCalled();
    expect(String(result.content)).toContain('requires human approval');
  });

  it('refuses a tool in deny without running it', async () => {
    const guarded = jest.fn(async () => 'deleted');
    const handler = withProgrammaticToolApproval(
      handlerWith(guarded),
      decide(GUARDED_TOOL, 'deny'),
    );

    const [result] = await runScript(handler);

    expect(guarded).not.toHaveBeenCalled();
    expect(String(result.content)).toContain('denied');
  });

  it('runs a tool the policy lets through', async () => {
    const guarded = jest.fn(async () => 'deleted');
    const handler = withProgrammaticToolApproval(
      handlerWith(guarded),
      decide('another_tool', 'ask'),
    );

    await runScript(handler);

    expect(guarded).toHaveBeenCalledTimes(1);
  });
});
