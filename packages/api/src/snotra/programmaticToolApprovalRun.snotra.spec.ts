/**
 * Fork (snotra) programmatic-tool-approval: createRun hands its hook registry to the tool handler
 * it gives Run.create, so a script tool reaches the bridge with the turn's hooks.
 */
import { tool } from '@langchain/core/tools';
import { Run, Providers, GraphEvents } from '@librechat/agents';
import { HumanMessage } from '@librechat/agents/langchain/messages';
import type { EventHandler, ToolExecuteBatchRequest } from '@librechat/agents';
import type { ToolExecuteOptions } from '~/agents/handlers';
import { createToolExecuteHandler } from '~/agents/handlers';
import { createRun } from '~/agents/run';

jest.mock('~/agents/prewarm', () => ({ markSandboxReady: jest.fn() }));

const SCRIPT_TOOL = 'run_tools_with_bash';

describe('createRun hands its hook registry to a script tool', () => {
  it('the bridge receives a registry through the handler given to Run.create', async () => {
    let seenRegistry: unknown = 'not-called';
    const scriptTool = tool(
      async (_input, config) => {
        seenRegistry = (config as { toolCall?: { hookContext?: { registry?: unknown } } }).toolCall
          ?.hookContext?.registry;
        return 'ok';
      },
      {
        name: SCRIPT_TOOL,
        description: 'script',
        schema: { type: 'object', properties: { code: { type: 'string' } } },
      },
    );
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
    await new Promise((resolve, reject) => {
      Promise.resolve(
        handed?.handle('on_tool_execute', {
          toolCalls: [{ id: 'outer_1', name: SCRIPT_TOOL, args: { code: 'x' } }],
          resolve,
          reject,
        } as unknown as ToolExecuteBatchRequest),
      ).catch(reject);
    });
    expect(seenRegistry).not.toBe('not-called');
    expect(seenRegistry).not.toBeUndefined();
  });
});
