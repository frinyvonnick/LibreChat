/**
 * Fork (snotra): an agent receives only the tools of the PC its builder boxes leave checked.
 * `execute_code` alone keeps every tool; an unchecked tool is neither offered to the model nor run
 * when the model calls it anyway, whatever the access mode of the conversation.
 */
jest.mock('@librechat/agents', () => ({
  ...jest.requireActual('@librechat/agents'),
  BashExecutionToolDefinition: {
    name: 'bash_tool',
    description: 'bash',
    schema: { type: 'object', properties: {} },
  },
  buildBashExecutionToolDescription: (): string => 'bash',
}));

jest.mock('winston', () => ({
  createLogger: jest.fn(() => ({
    write: jest.fn(),
    debug: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    info: jest.fn(),
  })),
  format: Object.assign(
    jest.fn((fn) => () => ({ transform: fn })),
    {
      combine: jest.fn(),
      colorize: jest.fn(),
      simple: jest.fn(),
      label: jest.fn(),
      timestamp: jest.fn(),
      printf: jest.fn(),
      errors: jest.fn(),
      splat: jest.fn(),
      json: jest.fn(),
    },
  ),
  addColors: jest.fn(),
  transports: { Console: jest.fn(), DailyRotateFile: jest.fn(), File: jest.fn() },
}));

jest.mock('~/utils', () => ({
  ...jest.requireActual('~/utils'),
  extractLibreChatParams: () => ({ resendFiles: false, modelOptions: { model: 'test-model' } }),
  getModelMaxTokens: () => 200000,
  getThreadData: jest.fn(),
}));

jest.mock('~/endpoints', () => ({
  getProviderConfig: () => ({
    getOptions: async () => ({ llmConfig: { model: 'test-model', maxTokens: 4096 } }),
    overrideProvider: 'openAI',
  }),
}));

jest.mock('~/files', () => ({ filterFilesByEndpointRuntimeConfig: jest.fn(() => []) }));
jest.mock('~/prompts', () => ({ generateArtifactsPrompt: jest.fn(() => null) }));
jest.mock('../agents/resources', () => ({
  primeResources: jest.fn().mockResolvedValue({ attachments: [], tool_resources: undefined }),
}));

import { Types } from 'mongoose';
import { Providers } from '@librechat/agents';
import { EModelEndpoint } from 'librechat-data-provider';
import type { Agent, AgentToolOptions } from 'librechat-data-provider';
import type { ToolExecuteBatchRequest, ToolExecuteResult } from '@librechat/agents';
import type { InitializeAgentDbMethods } from '../agents/initialize';
import type { CodeExecutionContext } from '../agents/execution';
import type { ServerRequest } from '~/types';
import type { AttachedCodeEnvironmentPolicySettings } from '../agents/hitl/byom';
import {
  createAttachedCodeEnvironmentPolicyHook,
  resolveAttachedCodeApprovalMode,
} from '../agents/hitl/byom';
import { createToolExecuteHandler } from '../agents/handlers';
import { initializeAgent } from '../agents/initialize';
import { agentToolOptionsSchema } from '../agents/validation';
import { refuseWithdrawnComputerTool } from './computerTools';

/** What the Coder léger definition unchecks: everything but reading, creating and editing. */
const CODER_LEGER_TOOL_OPTIONS: AgentToolOptions = {
  bash_tool: { enabled: false },
  run_tools_with_bash: { enabled: false },
  run_tools_with_code: { enabled: false },
  list_workspace_files: { enabled: false },
  search_workspace: { enabled: false },
  create_worktree: { enabled: false },
  remove_worktree: { enabled: false },
};

function attachedAgent(toolOptions?: AgentToolOptions) {
  const agent = {
    id: 'coder-leger',
    model: 'test-model',
    provider: Providers.OPENAI,
    tools: ['execute_code'],
    model_parameters: { model: 'test-model' },
    stateful_code_sessions: true,
    code_environment_id: 'yvonnick-pc',
    ...(toolOptions ? { tool_options: toolOptions } : {}),
  } as unknown as Agent;
  const req = {
    user: { id: 'user-1' },
    config: {
      endpoints: {
        [EModelEndpoint.agents]: {
          statefulCodeSessions: {
            environments: [
              {
                id: 'yvonnick-pc',
                name: 'PC',
                type: 'attached',
                baseURL: 'https://code.example.com/v1',
                owner: 'deployment',
                workerId: 'worker-a',
              },
            ],
          },
        },
      },
    },
  } as unknown as ServerRequest;
  const codeExecutionContext: CodeExecutionContext = {
    baseUrl: 'https://code.example.com/v1',
    codeSessionKey: 'execute_code:stateful:route:session',
    executionProfile: 'stateful',
    statefulSessions: true,
    environmentId: 'yvonnick-pc',
    environmentType: 'attached',
    bridgeWorkerId: 'worker-a',
    codeWorkspace: {
      environmentId: 'yvonnick-pc',
      workspaceId: 'project-a',
      operations: [
        'read_file',
        'write_file',
        'edit_file',
        'list_files',
        'search_text',
        'execute_command',
      ],
    },
  };
  const toolRegistry = new Map();
  const loadTools = jest.fn().mockResolvedValue({
    tools: [],
    toolContextMap: {},
    dynamicToolContextMap: {},
    toolRegistry,
    toolDefinitions: [],
    hasDeferredTools: false,
    codeExecutionContext,
  });
  const db: InitializeAgentDbMethods = {
    getProjectFiles: jest.fn().mockResolvedValue([]),
    getFiles: jest.fn().mockResolvedValue([]),
    getConvoFiles: jest.fn().mockResolvedValue([]),
    recordFilesUsage: jest.fn().mockResolvedValue(undefined),
    getUserKey: jest.fn().mockResolvedValue('user-1'),
    getUserKeyValues: jest.fn().mockResolvedValue([]),
    getToolFilesByIds: jest.fn().mockResolvedValue([]),
  };
  return { agent, req, loadTools, db, toolRegistry, codeExecutionContext };
}

async function initialize(toolOptions?: AgentToolOptions, withSkills = false) {
  const { agent, req, loadTools, db, toolRegistry, codeExecutionContext } =
    attachedAgent(toolOptions);
  const skillId = new Types.ObjectId();
  const result = await initializeAgent(
    {
      ...(withSkills ? { accessibleSkillIds: [skillId] } : {}),
      req,
      res: {} as never,
      agent,
      loadTools,
      endpointOption: { endpoint: EModelEndpoint.agents },
      allowedProviders: new Set([Providers.OPENAI]),
      isInitialAgent: true,
      codeEnvAvailable: true,
      statefulSessionsAvailable: true,
    },
    withSkills
      ? {
          ...db,
          listSkillsByAccess: async () => ({
            skills: [
              {
                _id: skillId,
                name: 'notes',
                description: 'Takes notes',
                deployment: true,
                author: new Types.ObjectId(),
              },
            ],
            has_more: false,
            after: null,
          }),
        }
      : db,
  );
  return { result, toolRegistry, codeExecutionContext };
}

describe('the tools of the PC an agent receives', () => {
  it('offers neither the command tool nor the unchecked tools to a restricted agent', async () => {
    const { result, toolRegistry } = await initialize(CODER_LEGER_TOOL_OPTIONS);

    expect(result.toolDefinitions?.map(({ name }) => name).sort()).toEqual([
      'create_file',
      'edit_file',
      'read_file',
    ]);
    expect(toolRegistry.has('bash_tool')).toBe(false);
    expect(toolRegistry.has('search_workspace')).toBe(false);
  });

  it('does not get an unchecked tool back from the skill catalog', async () => {
    const { result, toolRegistry } = await initialize(
      { ...CODER_LEGER_TOOL_OPTIONS, read_file: { enabled: false } },
      true,
    );
    const names = result.toolDefinitions?.map(({ name }) => name) ?? [];

    expect(names).toContain('skill');
    expect(names).not.toContain('bash_tool');
    expect(names).not.toContain('read_file');
    expect(toolRegistry.has('bash_tool')).toBe(false);
    expect(toolRegistry.has('read_file')).toBe(false);
  });

  it('keeps every tool of the PC for an agent that only checks execute_code', async () => {
    const { result } = await initialize();

    expect(result.toolDefinitions?.map(({ name }) => name)).toEqual(
      expect.arrayContaining([
        'bash_tool',
        'read_file',
        'create_file',
        'edit_file',
        'search_workspace',
        'list_workspace_files',
      ]),
    );
  });

  it("leaves the machine's operations alone, so the access mode reads the same machine", async () => {
    const { result, codeExecutionContext } = await initialize(CODER_LEGER_TOOL_OPTIONS);

    expect(result.codeExecutionContext).toBe(codeExecutionContext);
    expect(codeExecutionContext.codeWorkspace?.operations).toContain('execute_command');
  });
});

describe('a call to a withdrawn tool of the PC', () => {
  const restricted = { tool_options: CODER_LEGER_TOOL_OPTIONS } as unknown as Agent;

  function execute(toolCalls: ToolExecuteBatchRequest['toolCalls'], agent?: Agent) {
    const loadTools = jest.fn(async () => ({ loadedTools: [] }));
    const handler = createToolExecuteHandler({
      loadTools,
      refuseToolCall: (toolCall) => refuseWithdrawnComputerTool(toolCall, agent),
    });
    const results = new Promise<ToolExecuteResult[]>((resolve, reject) => {
      void handler.handle('on_tool_execute', {
        agentId: 'coder-leger',
        toolCalls,
        resolve,
        reject,
      } as ToolExecuteBatchRequest);
    });
    return { results, loadTools };
  }

  it('is refused on the server, even though the model was never offered it', async () => {
    const { results, loadTools } = execute(
      [{ id: 'call-1', name: 'bash_tool', args: { command: 'rm -rf workspace' } }],
      restricted,
    );

    await expect(results).resolves.toEqual([
      expect.objectContaining({
        toolCallId: 'call-1',
        status: 'error',
        errorMessage: expect.stringContaining('bash_tool'),
      }),
    ]);
    expect(loadTools).not.toHaveBeenCalled();
  });

  it('leaves a kept tool to run as before', () => {
    expect(
      refuseWithdrawnComputerTool({ id: 'call-2', name: 'create_file', args: {} }, restricted),
    ).toBeUndefined();
    expect(
      refuseWithdrawnComputerTool({ id: 'call-3', name: 'bash_tool', args: {} }, undefined),
    ).toBeUndefined();
  });
});

describe('Coder léger as the subagent of Ordinateur in full access', () => {
  const policies = new Map<string, AttachedCodeEnvironmentPolicySettings>(
    ['ordinateur', 'coder-leger'].map((agentId) => [
      agentId,
      {
        configSchema: {
          permissions: {
            fileWrite: { allowed: ['allow', 'ask', 'deny'], default: 'allow' },
            commandExecution: { allowed: ['allow', 'ask', 'deny'], default: 'allow' },
          },
        },
      },
    ]),
  );
  const signal = new AbortController().signal;

  it('still accepts full access, and lets the subagent write without asking', async () => {
    expect(resolveAttachedCodeApprovalMode('fullAccess', policies.values())).toBe('fullAccess');
    const hook = createAttachedCodeEnvironmentPolicyHook(
      new Set(policies.keys()),
      policies,
      'fullAccess',
    );

    await expect(
      hook(
        {
          toolName: 'create_file',
          executingAgentId: 'coder-leger',
          toolInput: { path: 'workspace/a.ts', text: 'x' },
        } as never,
        signal,
      ),
    ).resolves.toEqual({ decision: 'allow' });
  });

  it('does not give the subagent back a command full access would allow', () => {
    const agent = { tool_options: CODER_LEGER_TOOL_OPTIONS } as unknown as Agent;

    expect(
      refuseWithdrawnComputerTool({ id: 'call-4', name: 'bash_tool', args: {} }, agent),
    ).toMatchObject({ status: 'error' });
  });
});

describe('an unchecked tool of the PC in the saved agent', () => {
  it('survives the validation of the saved tool options', () => {
    expect(agentToolOptionsSchema.parse({ bash_tool: { enabled: false } })).toEqual({
      bash_tool: { enabled: false },
    });
  });
});
