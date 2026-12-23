const mockCreateRun = jest.fn();

jest.mock('@librechat/agents', () => ({
  ...jest.requireActual('@librechat/agents'),
  createMetadataAggregator: () => ({ handleLLMEnd: jest.fn(), collected: [] }),
  formatAgentMessages: jest.fn(() => ({
    messages: [],
    indexTokenCountMap: {},
    summary: undefined,
    boundaryTokenAdjustment: undefined,
  })),
}));

jest.mock('@librechat/api', () => ({
  ...jest.requireActual('@librechat/api'),
  checkAccess: jest.fn(),
  createRun: (...args) => mockCreateRun(...args),
  countTokens: jest.fn((text) => Math.ceil(String(text ?? '').length / 4)),
  createCachedTokenCounter: jest.fn(async () => () => 1),
  getAgentCheckpointer: jest.fn(),
  hasDurableAgentInterruptCheckpoint: jest.fn().mockResolvedValue(true),
  initializeAgent: jest.fn(),
  isHITLEnabled: jest.fn(() => false),
  loadAgent: jest.fn(),
  maybePrewarmCodeSandbox: jest.fn(),
}));

jest.mock('~/server/services/Config', () => ({ getMCPServerTools: jest.fn() }));
jest.mock('~/server/services/MCP', () => ({
  resolveConfigServers: jest.fn().mockResolvedValue({}),
}));
jest.mock('~/models', () => ({
  bulkInsertTransactions: jest.fn(),
  getCacheMultiplier: jest.fn(),
  getAgent: jest.fn(),
  getMultiplier: jest.fn(),
  getFiles: jest.fn(),
  getMessages: jest.fn().mockResolvedValue([]),
  getRoleByName: jest.fn(),
  getUserMemories: jest.fn(),
  getFormattedMemories: jest.fn(),
  isAgentTriggerPrincipalActive: jest.fn().mockResolvedValue(true),
  spendStructuredTokens: jest.fn(),
  spendTokens: jest.fn(),
  updateBalance: jest.fn(),
}));
jest.mock('~/config', () => ({
  getMCPManager: jest.fn(() => ({ formatInstructionsForContext: jest.fn().mockResolvedValue('') })),
}));

const { GraphEvents } = require('@librechat/agents');
const { ContentTypes, EModelEndpoint } = require('librechat-data-provider');
const { GenerationJobManager, recordMCPSignInPrompts } = jest.requireActual('@librechat/api');
const AgentClient = require('../client');

const AUTH_URL = 'https://canvas.example.com/authorize?state=abc';
const EXPIRES_AT = 1_900_000_000_000;

function makeClient() {
  const client = new AgentClient({
    req: {
      user: { id: 'user-123' },
      body: { endpoint: EModelEndpoint.agents },
      config: { endpoints: { [EModelEndpoint.agents]: {} } },
    },
    res: {},
    agent: {
      id: 'agent-123',
      endpoint: EModelEndpoint.openAI,
      provider: EModelEndpoint.openAI,
      instructions: 'Base agent instructions',
      model_parameters: { model: 'gpt-4' },
      tools: [],
    },
    endpoint: EModelEndpoint.agents,
    endpointTokenConfig: {},
    eventHandlers: {},
    contentParts: [],
    collectedUsage: [],
    artifactPromises: [],
  });
  client.conversationId = 'convo-123';
  client.responseMessageId = 'response-123';
  client.maxContextTokens = 4096;
  client.recordCollectedUsage = jest.fn().mockResolvedValue();
  return client;
}

/**
 * What the sign-in tool does during the run: its transport publishes the prompt for the call,
 * and the call lands in the turn's parts with its answer.
 */
function signInDuringRun(client) {
  return jest.fn(async () => {
    const transport = recordMCPSignInPrompts(client.options.req, {
      sendEvent: jest.fn(),
      jobs: { emitChunk: jest.fn().mockResolvedValue(undefined) },
    });
    transport.sendEvent(
      {},
      {
        event: GraphEvents.ON_RUN_STEP_DELTA,
        data: {
          id: 'step_1:oauth:call_1',
          delta: {
            type: 'tool_calls',
            tool_calls: [{ id: 'oauth:call_1', name: 'oauth' }],
            auth: AUTH_URL,
            expires_at: EXPIRES_AT,
          },
        },
      },
    );
    client.contentParts.push({
      type: ContentTypes.TOOL_CALL,
      tool_call: {
        id: 'call_1',
        name: 'sign_in_mcp_canvas-drop',
        args: '',
        output: 'The user is asked to sign in',
        progress: 1,
      },
    });
  });
}

/** Fork (snotra): both ends of a turn put the sign-in prompt on its saved call. */
describe('AgentClient keeps a sign-in prompt on its saved call', () => {
  afterAll(async () => {
    await GenerationJobManager.destroy();
  });

  beforeEach(() => jest.clearAllMocks());

  it('at the end of a turn', async () => {
    const client = makeClient();
    client.processMemory = jest.fn();
    client.runMemory = jest.fn().mockResolvedValue();
    mockCreateRun.mockResolvedValueOnce({
      Graph: null,
      graphRunnable: { getState: jest.fn().mockResolvedValue({ values: { messages: [] } }) },
      processStream: signInDuringRun(client),
      getCalibrationRatio: jest.fn(() => 0),
      getInterrupt: jest.fn(() => undefined),
    });

    await client.chatCompletion({ payload: [] });

    expect(mockCreateRun).toHaveBeenCalledTimes(1);
    expect(client.contentParts[0].tool_call).toEqual(
      expect.objectContaining({ id: 'call_1', auth: AUTH_URL, expires_at: EXPIRES_AT }),
    );
  });

  it('at the end of a turn resumed after an approval', async () => {
    const client = makeClient();
    const job = await GenerationJobManager.createJob('convo-123', 'user-123', 'convo-123');
    client.jobCreatedAt = job.createdAt;
    mockCreateRun.mockResolvedValueOnce({
      Graph: null,
      resume: signInDuringRun(client),
      processStream: jest.fn().mockResolvedValue(),
      getCalibrationRatio: jest.fn(() => 0),
      getInterrupt: jest.fn(() => undefined),
    });

    await client.resumeCompletion({
      resumeValue: { approved: true },
      streamId: 'convo-123',
      checkpointNamespace: 'sign-in-prompt',
    });

    expect(mockCreateRun).toHaveBeenCalledTimes(1);
    expect(client.contentParts[0].tool_call).toEqual(
      expect.objectContaining({ id: 'call_1', auth: AUTH_URL, expires_at: EXPIRES_AT }),
    );
  });
});
