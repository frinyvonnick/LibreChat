/**
 * Fork (snotra) tool-loop-guard and programmatic-tool-approval wrap the same `ON_TOOL_EXECUTE`
 * handler in `createRun`. Both must hold together: a script tool reaches the bridge with the
 * turn's hooks, and the same script call repeated with the same result is still answered by the
 * guard without running.
 */
import { tool } from '@langchain/core/tools';
import { Run, Providers, GraphEvents } from '@librechat/agents';
import { HumanMessage } from '@librechat/agents/langchain/messages';
import type { EventHandler, ToolExecuteBatchRequest, ToolExecuteResult } from '@librechat/agents';
import { createToolExecuteHandler } from '~/agents/handlers';
import type { ToolExecuteOptions } from '~/agents/handlers';
import { createRun } from '~/agents/run';

jest.mock('~/agents/prewarm', () => ({ markSandboxReady: jest.fn() }));

const SCRIPT_TOOL = 'run_tools_with_bash';
/** Default `identicalResultsBeforeRedirect` is two: the third identical call is redirected. */
const CALLS = 3;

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
    for (let call = 1; call <= CALLS; call++) {
      const batch = await new Promise<ToolExecuteResult[]>((resolve, reject) => {
        void handed.handle('on_tool_execute', {
          toolCalls: [{ id: `outer_${call}`, name: SCRIPT_TOOL, args: { code: 'x' } }],
          resolve,
          reject,
        } as unknown as ToolExecuteBatchRequest);
      });
      results.push(batch[0]);
    }

    expect(registries).toHaveLength(CALLS - 1);
    for (const registry of registries) {
      expect(registry).toBeDefined();
    }
    expect(String(results[CALLS - 1].content)).toContain('Not run');
  });
});
