/**
 * Fork (snotra) sre-espace-persistant: the outside behaviour of the reservation at run time. An
 * agent saved in `agent-user` before the yaml left it out of `snotra.statefulCode.agentUserAgentIds`
 * stops before its tools load; a listed agent runs on the stateful route. The mocks are those of
 * `computerTools.snotra.spec.ts`; `initializeAgent` and the code route rule are real.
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

import { Providers } from '@librechat/agents';
import { EModelEndpoint, ErrorTypes } from 'librechat-data-provider';
import type { Agent } from 'librechat-data-provider';
import type { InitializeAgentDbMethods } from '../agents/initialize';
import type { ServerRequest } from '~/types';
import { initializeAgent } from '../agents/initialize';

const LISTED_AGENT_ID = 'agent_sre';
const STATEFUL_BASE_URL = 'https://stateful-code.example.com/v1/';

/** An agent saved in `agent-user`, run the way a chat turn runs it, on a deployment that allows
 * `agent-user` and reserves it to `LISTED_AGENT_ID`. */
async function runSavedAgentUserAgent(agentId: string) {
  const agent = {
    id: agentId,
    model: 'test-model',
    provider: Providers.OPENAI,
    tools: ['execute_code'],
    model_parameters: { model: 'test-model' },
    stateful_code_sessions: true,
    stateful_code_environment: 'agent-user',
  } as unknown as Agent;
  const req = {
    user: { id: 'user-1' },
    config: {
      endpoints: {
        [EModelEndpoint.agents]: {
          statefulCodeSessions: { allowedEnvironments: ['agent-user', 'conversation'] },
        },
      },
      config: { snotra: { statefulCode: { agentUserAgentIds: [LISTED_AGENT_ID] } } },
    },
  } as unknown as ServerRequest;
  const loadTools = jest.fn().mockResolvedValue({
    tools: [],
    toolContextMap: {},
    dynamicToolContextMap: {},
    toolRegistry: new Map(),
    toolDefinitions: [],
    hasDeferredTools: false,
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
  const run = initializeAgent(
    {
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
    db,
  );
  return { run, loadTools };
}

describe('a chat turn of an agent saved in agent-user', () => {
  beforeEach(() => {
    process.env.LIBRECHAT_CODE_BASEURL_STATEFUL = STATEFUL_BASE_URL;
  });
  afterEach(() => {
    delete process.env.LIBRECHAT_CODE_BASEURL_STATEFUL;
  });

  it('stops before any tool loads when the agent is not in the list', async () => {
    const { run, loadTools } = await runSavedAgentUserAgent('agent_other');
    await expect(run).rejects.toMatchObject({
      code: ErrorTypes.STATEFUL_CODE_ENVIRONMENT_NOT_ALLOWED,
      message: 'Stateful code environment is not allowed by this deployment: agent-user',
    });
    expect(loadTools).not.toHaveBeenCalled();
  });

  it('runs the listed agent on the stateful route', async () => {
    const { run, loadTools } = await runSavedAgentUserAgent(LISTED_AGENT_ID);
    const result = await run;
    expect(result.statefulCodeSessions).toBe(true);
    expect(loadTools).toHaveBeenCalledWith(
      expect.objectContaining({
        codeExecutionContext: expect.objectContaining({ executionProfile: 'stateful' }),
      }),
    );
  });
});
