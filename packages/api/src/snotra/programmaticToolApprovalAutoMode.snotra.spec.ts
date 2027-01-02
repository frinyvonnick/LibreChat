/**
 * Fork (snotra) programmatic-tool-approval and the auto mode together: a tool a script calls goes
 * under a card like a direct call, but the run's judge decides first. Its verdict `allow` runs the
 * call; any other verdict refuses it, without running. A `humanOnly` tool never reaches the judge.
 */
import { tool } from '@langchain/core/tools';
import { HookRegistry, executeTools } from '@librechat/agents';
import type {
  ProgrammaticHookContext,
  ToolExecuteBatchRequest,
  ToolExecuteResult,
  ToolMap,
} from '@librechat/agents';
import type {
  AutoModeJudgeInput,
  AutoModeJudgeVerdict,
  ToolApprovalArbiter,
} from './toolApprovalAutoMode';
import type { ToolExecuteOptions } from '~/agents/handlers';
import { withProgrammaticToolApproval } from './programmaticToolApproval';
import { buildToolApprovalArbiter } from './toolApprovalAutoMode';
import { createToolExecuteHandler } from '~/agents/handlers';

jest.mock('~/agents/prewarm', () => ({ markSandboxReady: jest.fn() }));

const GUARDED_TOOL = 'get_env_values';
const SCRIPT_TOOL = 'run_tools_with_bash';
const GUARDED_ARGS = { server: 'coolify', key: 'OTEL_EXPORTER_OTLP_HEADERS' };

/** The sandbox asked for `get_env_values`: the script tool hands the call to the SDK's bridge. */
function scriptTool() {
  return tool(
    async (_input, config) => {
      const injected = (
        config as { toolCall?: { toolMap?: ToolMap; hookContext?: ProgrammaticHookContext } }
      ).toolCall;
      const results = await executeTools(
        [{ id: 'call_1', name: GUARDED_TOOL, input: GUARDED_ARGS }],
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
    schema: { type: 'object', properties: { server: { type: 'string' }, key: { type: 'string' } } },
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

/** The turn's policy: `get_env_values` is in `ask`, whatever the person wrote. */
function askingPolicy(requiresHuman = false): HookRegistry {
  const registry = new HookRegistry();
  registry.register('PreToolUse', {
    hooks: [
      async (input) => {
        if (input.toolName !== GUARDED_TOOL) {
          return {};
        }
        if (!requiresHuman) {
          return { decision: 'ask' as const, reason: 'mcp:*:get_env_values' };
        }
        return {
          decision: 'ask' as const,
          reason: 'Cette action demande toujours une personne.',
          requiresHuman: true,
        };
      },
    ],
  });
  return registry;
}

/** The run's judge over one verdict, as `buildToolApprovalArbiter` builds it. */
function arbiterOf(verdict: AutoModeJudgeVerdict, userMessages: string[]): ToolApprovalArbiter {
  return buildToolApprovalArbiter(async () => verdict, { userMessages });
}

function handlerUnder(guarded: jest.Mock, arbiter: ToolApprovalArbiter, requiresHuman = false) {
  return withProgrammaticToolApproval(handlerWith(guarded), askingPolicy(requiresHuman), {
    arbiter,
    arbiterTimeoutMs: 5000,
  });
}

function runScript(handler: ReturnType<typeof handlerWith>) {
  return new Promise<ToolExecuteResult[]>((resolve, reject) => {
    handler.handle('on_tool_execute', {
      toolCalls: [{ id: 'outer_1', name: SCRIPT_TOOL, args: { code: `read('${GUARDED_TOOL}')` } }],
      resolve,
      reject,
    } as unknown as ToolExecuteBatchRequest);
  });
}

describe('a script calls a tool the run judge decides on (fork snotra)', () => {
  it('runs the call the judge lets through, and shows the judge what the person wrote', async () => {
    const guarded = jest.fn(async () => 'the value');
    const seen: AutoModeJudgeInput[] = [];
    const arbiter = buildToolApprovalArbiter(
      async (input) => {
        seen.push(input);
        return { verdict: 'allow', stage: 1, judgeMs: 12 };
      },
      {
        userMessages: ['Recopie OTEL_EXPORTER_OTLP_HEADERS de librechat-server.'],
        agentName: 'SRE',
      },
    );

    const [result] = await runScript(handlerUnder(guarded, arbiter));

    expect(guarded).toHaveBeenCalledTimes(1);
    expect(String(result.content)).not.toContain('requires human approval');
    expect(seen[0]).toMatchObject({
      agentName: 'SRE',
      userMessages: ['Recopie OTEL_EXPORTER_OTLP_HEADERS de librechat-server.'],
      call: { name: GUARDED_TOOL, arguments: GUARDED_ARGS },
      requiresHuman: false,
    });
  });

  it('refuses the call the judge keeps under a card, without running it', async () => {
    const guarded = jest.fn(async () => 'the value');
    const arbiter = arbiterOf(
      { verdict: 'ask', rule: 'R03', reason: 'Un autre service que celui nommé.' },
      ['Recopie OTEL_EXPORTER_OTLP_HEADERS de librechat-server.'],
    );

    const [result] = await runScript(handlerUnder(guarded, arbiter));

    expect(guarded).not.toHaveBeenCalled();
    expect(String(result.content)).toContain(
      'Pourquoi cette carte : Un autre service que celui nommé. (R03)',
    );
  });

  it('keeps the card of a humanOnly tool without ever asking the judge', async () => {
    const guarded = jest.fn(async () => 'the value');
    let asked = false;
    const arbiter = buildToolApprovalArbiter(
      async () => {
        asked = true;
        return { verdict: 'allow' };
      },
      { userMessages: ['lis la valeur'] },
    );

    const [result] = await runScript(handlerUnder(guarded, arbiter, true));

    expect(guarded).not.toHaveBeenCalled();
    expect(asked).toBe(false);
    expect(String(result.content)).toContain('demande toujours une personne');
  });
});
