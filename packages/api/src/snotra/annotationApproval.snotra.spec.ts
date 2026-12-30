import { executeHooks } from '@librechat/agents';
import type { TToolApprovalPolicy } from 'librechat-data-provider';
import type { AppConfig } from '@librechat/data-schemas';
import type { LoadToolDefinitionsDeps } from '~/tools/definitions';
import {
  keepToolAnnotations,
  forgetMCPToolAnnotations,
  rememberMCPToolAnnotations,
} from './toolAnnotations';
import {
  forgetAgentToolApprovalModes,
  registerMCPToolAnnotationApprovalHook,
} from './annotationApproval';
import { createAgentToolApprovalSession } from '~/agents/hitl/modes';
import { buildToolApprovalHooks } from '~/agents/hitl/hooks';
import { clearToolApprovalHooks } from '~/agents/hitl/hooks';
import { buildHITLRunWiring } from '~/agents/hitl/runtime';
import { loadToolDefinitions } from '~/tools/definitions';
import { formatMCPServerTools } from '~/mcp/tools';

const BYPASS: TToolApprovalPolicy = { enabled: true, mode: 'bypass' };

/** The decision a run built from `policy` reaches for one call, through the SDK's own fold. */
async function decide(
  toolName: string,
  {
    policy = BYPASS,
    userId = 'user-1',
    appConfig,
    agents,
  }: {
    policy?: TToolApprovalPolicy;
    /** `null` builds the run without a user. */
    userId?: string | null;
    appConfig?: AppConfig;
    /** Agents of the run, given their per-tool `approval_mode` the way `run.ts` does. */
    agents?: Parameters<typeof createAgentToolApprovalSession>[0]['agents'];
  } = {},
): Promise<string | undefined> {
  const context = { userId: userId ?? undefined, appConfig };
  const session = agents && createAgentToolApprovalSession({ agents });
  const wiring = buildHITLRunWiring(
    policy,
    context,
    [],
    session ? [{ hook: session.hook }, ...buildToolApprovalHooks(context)] : undefined,
  );
  const result = await executeHooks({
    registry: wiring!.hooks,
    matchQuery: toolName,
    input: {
      hook_event_name: 'PreToolUse',
      runId: 'annotations',
      toolName,
      toolInput: {},
      toolUseId: 'call-1',
      executingAgentId: agents?.[0]?.id,
    },
  });
  return result.decision ?? 'allow';
}

describe('approval card derived from MCP tool annotations', () => {
  beforeEach(() => {
    forgetMCPToolAnnotations();
    registerMCPToolAnnotationApprovalHook();
  });
  afterEach(() => {
    clearToolApprovalHooks();
    forgetMCPToolAnnotations();
    forgetAgentToolApprovalModes();
  });

  test('asks before a tool that declares itself destructive', async () => {
    rememberMCPToolAnnotations('user-1', 'delete_user_mcp_logto', { destructiveHint: true });
    expect(await decide('delete_user_mcp_logto')).toBe('ask');
  });

  test('asks before a tool that reaches the open world', async () => {
    rememberMCPToolAnnotations('user-1', 'send_mail_mcp_mail', {
      destructiveHint: false,
      openWorldHint: true,
    });
    expect(await decide('send_mail_mcp_mail')).toBe('ask');
  });

  test('asks before a tool that carries no annotation', async () => {
    rememberMCPToolAnnotations('user-1', 'rotate_mcp_logto', undefined);
    expect(await decide('rotate_mcp_logto')).toBe('ask');
  });

  test('asks before a tool whose annotations hold no hint at all', async () => {
    rememberMCPToolAnnotations('user-1', 'rotate_mcp_logto', keepToolAnnotations({}).annotations);
    expect(await decide('rotate_mcp_logto')).toBe('ask');
  });

  test('lets a read-only tool pass, even when it also says destructive', async () => {
    rememberMCPToolAnnotations('user-1', 'list_users_mcp_logto', {
      readOnlyHint: true,
      destructiveHint: true,
    });
    expect(await decide('list_users_mcp_logto')).toBe('allow');
  });

  test('lets a tool pass that says it is neither destructive nor open world', async () => {
    rememberMCPToolAnnotations('user-1', 'create_note_mcp_memos', {
      readOnlyHint: false,
      destructiveHint: false,
      openWorldHint: false,
    });
    expect(await decide('create_note_mcp_memos')).toBe('allow');
  });

  test('asks before a tool that only says it is not read-only (spec defaults)', async () => {
    rememberMCPToolAnnotations('user-1', 'deploy_mcp_coolify', { readOnlyHint: false });
    expect(await decide('deploy_mcp_coolify')).toBe('ask');
  });

  test('asks when destructive is left out, by the spec default', async () => {
    rememberMCPToolAnnotations('user-1', 'create_note_mcp_memos', {
      readOnlyHint: false,
      openWorldHint: false,
    });
    expect(await decide('create_note_mcp_memos')).toBe('ask');
  });

  test('asks when open world is left out, by the spec default', async () => {
    rememberMCPToolAnnotations('user-1', 'create_note_mcp_memos', { destructiveHint: false });
    expect(await decide('create_note_mcp_memos')).toBe('ask');
  });

  test('a yaml allow rule wins over a destructive annotation', async () => {
    rememberMCPToolAnnotations('user-1', 'delete_user_mcp_logto', { destructiveHint: true });
    const policy: TToolApprovalPolicy = { ...BYPASS, allow: ['mcp:logto:delete_user'] };
    const appConfig = { endpoints: { agents: { toolApproval: policy } } } as unknown as AppConfig;
    expect(await decide('delete_user_mcp_logto', { policy, appConfig })).toBe('allow');
  });

  test('a yaml ask rule wins over a read-only annotation', async () => {
    rememberMCPToolAnnotations('user-1', 'list_users_mcp_logto', { readOnlyHint: true });
    const policy: TToolApprovalPolicy = { ...BYPASS, ask: ['mcp:logto:list_users'] };
    const appConfig = { endpoints: { agents: { toolApproval: policy } } } as unknown as AppConfig;
    expect(await decide('list_users_mcp_logto', { policy, appConfig })).toBe('ask');
  });

  test("one user's server never decides for another user's tool of the same name", async () => {
    rememberMCPToolAnnotations('user-1', 'delete_user_mcp_logto', { readOnlyHint: true });
    rememberMCPToolAnnotations('user-2', 'delete_user_mcp_logto', { destructiveHint: true });
    expect(await decide('delete_user_mcp_logto', { userId: 'user-2' })).toBe('ask');
    expect(await decide('delete_user_mcp_logto', { userId: 'user-1' })).toBe('allow');
  });

  test('leaves a sign-in tool and a built-in tool to the configured policy', async () => {
    expect(await decide('sign_in_mcp_logto')).toBe('allow');
    expect(await decide('sign_in_to_server_mcp_logto')).toBe('allow');
    expect(await decide('web_search')).toBe('allow');
  });

  test('asks before an MCP tool no catalog load recorded for this user', async () => {
    rememberMCPToolAnnotations('user-2', 'delete_user_mcp_logto', { readOnlyHint: true });
    expect(await decide('delete_user_mcp_logto')).toBe('ask');
  });

  test('asks before an MCP tool when the run has no user', async () => {
    rememberMCPToolAnnotations('user-1', 'list_users_mcp_logto', { readOnlyHint: true });
    expect(await decide('list_users_mcp_logto', { userId: null })).toBe('ask');
  });

  test('asks when the tool was loaded without a user to record it for', async () => {
    rememberMCPToolAnnotations(undefined, 'list_users_mcp_logto', { readOnlyHint: true });
    expect(await decide('list_users_mcp_logto', { userId: null })).toBe('ask');
    expect(await decide('list_users_mcp_logto')).toBe('ask');
  });

  test("an agent's own allow mode on the tool wins over its annotations", async () => {
    rememberMCPToolAnnotations('user-1', 'delete_user_mcp_logto', { destructiveHint: true });
    const agents = [
      { id: 'sre', tool_options: { delete_user_mcp_logto: { approval_mode: 'allow' as const } } },
    ];
    expect(await decide('delete_user_mcp_logto', { agents })).toBe('allow');
  });

  test("an agent's own ask mode on a read-only tool still asks", async () => {
    rememberMCPToolAnnotations('user-1', 'list_users_mcp_logto', { readOnlyHint: true });
    const agents = [
      { id: 'sre', tool_options: { list_users_mcp_logto: { approval_mode: 'ask' as const } } },
    ];
    expect(await decide('list_users_mcp_logto', { agents })).toBe('ask');
  });

  test('an agent without a mode on the tool follows the annotations', async () => {
    rememberMCPToolAnnotations('user-1', 'delete_user_mcp_logto', { destructiveHint: true });
    const agents = [
      { id: 'sre', tool_options: { other_mcp_logto: { approval_mode: 'allow' as const } } },
    ];
    expect(await decide('delete_user_mcp_logto', { agents })).toBe('ask');
  });

  test("a yaml deny rule wins over an agent's allow mode", async () => {
    rememberMCPToolAnnotations('user-1', 'delete_user_mcp_logto', { destructiveHint: true });
    const policy: TToolApprovalPolicy = { ...BYPASS, deny: ['mcp:logto:delete_user'] };
    const agents = [
      { id: 'sre', tool_options: { delete_user_mcp_logto: { approval_mode: 'allow' as const } } },
    ];
    expect(await decide('delete_user_mcp_logto', { policy, agents })).toBe('deny');
  });

  test("leaves the computer server's tools to their own judge, other servers keep the card", async () => {
    const activating = { readOnlyHint: false, destructiveHint: true, openWorldHint: true };
    rememberMCPToolAnnotations('user-1', 'desktop_click_mcp_computer', activating);
    rememberMCPToolAnnotations('user-1', 'write_draft_file_mcp_canvas-drop', {
      readOnlyHint: false,
      destructiveHint: true,
      openWorldHint: false,
    });
    expect(await decide('desktop_click_mcp_computer')).toBe('allow');
    expect(await decide('write_draft_file_mcp_canvas-drop')).toBe('ask');
  });

  test("a yaml ask rule wins over an agent's allow mode", async () => {
    rememberMCPToolAnnotations('user-1', 'list_users_mcp_logto', { readOnlyHint: true });
    const policy: TToolApprovalPolicy = { ...BYPASS, ask: ['mcp:logto:list_users'] };
    const agents = [
      { id: 'sre', tool_options: { list_users_mcp_logto: { approval_mode: 'allow' as const } } },
    ];
    expect(await decide('list_users_mcp_logto', { policy, agents })).toBe('ask');
  });

  test('keeps only boolean standard hints from what a server sends', () => {
    expect(
      keepToolAnnotations({
        annotations: {
          title: 'Delete',
          readOnlyHint: 'yes',
          destructiveHint: true,
          openWorldHint: false,
          idempotentHint: true,
          extra: 1,
        } as unknown as Record<string, unknown>,
      }),
    ).toEqual({
      annotations: { destructiveHint: true, openWorldHint: false, idempotentHint: true },
    });
    expect(
      keepToolAnnotations({ annotations: 'nope' as unknown as Record<string, unknown> }),
    ).toEqual({});
    expect(keepToolAnnotations({})).toEqual({});
  });

  test('the MCP catalog keeps the annotations a server lists', () => {
    const catalog = formatMCPServerTools('logto', [
      {
        name: 'delete_user',
        description: 'Delete a user',
        inputSchema: { type: 'object', properties: {} },
        annotations: { destructiveHint: true },
      },
      { name: 'list_users', inputSchema: { type: 'object', properties: {} } },
    ]);
    expect(catalog['delete_user_mcp_logto'].annotations).toEqual({ destructiveHint: true });
    expect(catalog['list_users_mcp_logto'].annotations).toBeUndefined();
  });

  test("loading an agent's tools from the catalog arms the card for that user", async () => {
    const getOrFetchMCPServerTools: LoadToolDefinitionsDeps['getOrFetchMCPServerTools'] =
      async () =>
        formatMCPServerTools('logto', [
          {
            name: 'delete_user',
            inputSchema: { type: 'object', properties: {} },
            annotations: { destructiveHint: true },
          },
          {
            name: 'list_users',
            inputSchema: { type: 'object', properties: {} },
            annotations: { readOnlyHint: true },
          },
        ]);
    await loadToolDefinitions(
      {
        userId: 'user-1',
        agentId: 'sre',
        tools: ['delete_user_mcp_logto', 'list_users_mcp_logto'],
      },
      { getOrFetchMCPServerTools, isBuiltInTool: () => false },
    );
    expect(await decide('delete_user_mcp_logto')).toBe('ask');
    expect(await decide('list_users_mcp_logto')).toBe('allow');
  });

  test("loading every tool of a server (the server's placeholder) arms the card too", async () => {
    const getOrFetchMCPServerTools: LoadToolDefinitionsDeps['getOrFetchMCPServerTools'] =
      async () =>
        formatMCPServerTools('logto', [
          { name: 'delete_user', inputSchema: { type: 'object', properties: {} } },
          {
            name: 'list_users',
            inputSchema: { type: 'object', properties: {} },
            annotations: { readOnlyHint: true },
          },
        ]);
    await loadToolDefinitions(
      { userId: 'user-1', agentId: 'sre', tools: ['sys__all__sys_mcp_logto'] },
      { getOrFetchMCPServerTools, isBuiltInTool: () => false },
    );
    expect(await decide('delete_user_mcp_logto')).toBe('ask');
    expect(await decide('list_users_mcp_logto')).toBe('allow');
  });

  test('a new catalog load replaces what an earlier load said of that server', async () => {
    let listed = [
      {
        name: 'purge',
        inputSchema: { type: 'object' as const, properties: {} },
        annotations: { readOnlyHint: true },
      },
    ];
    const getOrFetchMCPServerTools: LoadToolDefinitionsDeps['getOrFetchMCPServerTools'] =
      async () => formatMCPServerTools('logto', listed);
    const load = () =>
      loadToolDefinitions(
        { userId: 'user-1', agentId: 'sre', tools: ['sys__all__sys_mcp_logto'] },
        { getOrFetchMCPServerTools, isBuiltInTool: () => false },
      );
    await load();
    expect(await decide('purge_mcp_logto')).toBe('allow');
    listed = [
      {
        name: 'list_users',
        inputSchema: { type: 'object' as const, properties: {} },
        annotations: { readOnlyHint: true },
      },
    ];
    await load();
    expect(await decide('purge_mcp_logto')).toBe('ask');
  });
});
