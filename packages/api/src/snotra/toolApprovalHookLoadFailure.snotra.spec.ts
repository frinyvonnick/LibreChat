import { executeHooks } from '@librechat/agents';
import { logger } from '@librechat/data-schemas';
import type { PreToolUseHookInput } from '@librechat/agents';
import type { ResolvedToolApprovalHook } from '~/agents/hitl/hooks';
import { buildToolApprovalHooks, clearToolApprovalHooks } from '~/agents/hitl/hooks';
import { loadToolApprovalHooks } from '~/agents/hitl/hookLoader';
import { buildHITLRunWiring } from '~/agents/hitl/runtime';

const GIT_PUSH_MATCHER = '^(?:bash_tool|execute_code)$';

const goodModule = () => () => async () => ({});

function preToolUseInput(toolName: string): PreToolUseHookInput {
  return {
    hook_event_name: 'PreToolUse',
    runId: 'run-1',
    toolName,
    toolInput: { command: 'git push' },
    toolUseId: 'call-1',
  };
}

async function decide(hook: ResolvedToolApprovalHook, toolName: string) {
  return hook.hook(preToolUseInput(toolName), new AbortController().signal);
}

describe('a tool-approval hook module that fails to load denies the tools it covers (fork snotra)', () => {
  beforeEach(() => {
    jest.spyOn(logger, 'error').mockImplementation(() => logger);
    jest.spyOn(logger, 'info').mockImplementation(() => logger);
  });

  afterEach(async () => {
    await loadToolApprovalHooks([]);
    clearToolApprovalHooks();
    jest.restoreAllMocks();
  });

  test('denies the tools of its matcher when the module cannot be imported', async () => {
    const importModule = jest.fn(async () => {
      throw new SyntaxError('Unexpected token');
    });
    await loadToolApprovalHooks(
      [{ module: './hooks/git-push-ask.mjs', matcher: GIT_PUSH_MATCHER }],
      { importModule },
    );

    const hooks = buildToolApprovalHooks({});

    expect(hooks).toHaveLength(1);
    expect(hooks[0].matcher).toBe(GIT_PUSH_MATCHER);
    const output = await decide(hooks[0], 'bash_tool');
    expect(output.decision).toBe('deny');
    expect(output.reason).toContain('./hooks/git-push-ask.mjs');
    expect(logger.error).toHaveBeenCalled();
  });

  test('denies when the module does not export a builder', async () => {
    const importModule = jest.fn(async () => ({ default: { notAFunction: true } }));
    await loadToolApprovalHooks([{ module: './bad.mjs', matcher: GIT_PUSH_MATCHER }], {
      importModule,
    });

    const [hook] = buildToolApprovalHooks({});

    expect((await decide(hook, 'execute_code')).decision).toBe('deny');
  });

  test('denies when the builder does not return a factory', async () => {
    const importModule = jest.fn(async () => ({ default: () => 'not a factory' }));
    await loadToolApprovalHooks([{ module: './bad.mjs', matcher: GIT_PUSH_MATCHER }], {
      importModule,
    });

    const [hook] = buildToolApprovalHooks({});

    expect((await decide(hook, 'bash_tool')).decision).toBe('deny');
  });

  test('denies every tool when the matcher itself does not compile', async () => {
    const importModule = jest.fn(async () => ({ default: goodModule }));
    await loadToolApprovalHooks([{ module: './hook.mjs', matcher: '([unclosed' }], {
      importModule,
    });

    const [hook] = buildToolApprovalHooks({});

    expect(hook.matcher).toBeUndefined();
    expect((await decide(hook, 'read_file')).decision).toBe('deny');
  });

  test('leaves a module that loads untouched', async () => {
    const importModule = jest.fn(async () => ({ default: goodModule }));
    await loadToolApprovalHooks([{ module: './hook.mjs', matcher: GIT_PUSH_MATCHER }], {
      importModule,
    });

    const [hook] = buildToolApprovalHooks({});

    expect(await decide(hook, 'bash_tool')).toEqual({});
  });

  test('blocks a covered tool and lets another run through the run wiring in bypass mode', async () => {
    const importModule = jest.fn(async () => {
      throw new Error('missing file');
    });
    await loadToolApprovalHooks(
      [{ module: './hooks/git-push-ask.mjs', matcher: GIT_PUSH_MATCHER }],
      { importModule },
    );
    const wiring = buildHITLRunWiring({ enabled: true, mode: 'bypass' });

    const decideThroughRun = (toolName: string) =>
      executeHooks({
        registry: wiring!.hooks,
        matchQuery: toolName,
        input: preToolUseInput(toolName),
      });

    expect((await decideThroughRun('bash_tool')).decision).toBe('deny');
    expect((await decideThroughRun('read_file')).decision).not.toBe('deny');
  });

  test('denies through the run wiring when a loaded hook throws at call time', async () => {
    const throwingModule = () => () => async () => {
      throw new Error('policy crashed');
    };
    const importModule = jest.fn(async () => ({ default: throwingModule }));
    await loadToolApprovalHooks(
      [{ module: './hooks/git-push-ask.mjs', matcher: GIT_PUSH_MATCHER }],
      { importModule },
    );
    const wiring = buildHITLRunWiring({ enabled: true, mode: 'bypass' });

    const result = await executeHooks({
      registry: wiring!.hooks,
      matchQuery: 'bash_tool',
      input: preToolUseInput('bash_tool'),
    });

    expect(result.decision).toBe('deny');
    expect(result.reason).toBe('Approval policy could not be evaluated');
  });

  test('clears the refusals with the registered hooks', async () => {
    const importModule = jest.fn(async () => {
      throw new Error('missing file');
    });
    await loadToolApprovalHooks([{ module: './hook.mjs', matcher: GIT_PUSH_MATCHER }], {
      importModule,
    });

    clearToolApprovalHooks();

    expect(buildToolApprovalHooks({})).toEqual([]);
  });

  test('drops the refusal once a config reload loads the module', async () => {
    const failing = jest.fn(async () => {
      throw new Error('missing file');
    });
    await loadToolApprovalHooks([{ module: './hook.mjs', matcher: GIT_PUSH_MATCHER }], {
      importModule: failing,
    });
    const working = jest.fn(async () => ({ default: goodModule }));
    await loadToolApprovalHooks([{ module: './hook.mjs', matcher: GIT_PUSH_MATCHER }], {
      importModule: working,
    });

    const hooks = buildToolApprovalHooks({});

    expect(hooks).toHaveLength(1);
    expect(await decide(hooks[0], 'bash_tool')).toEqual({});
  });
});
