const mockCreateRun = jest.fn();
const mockRuntimeCounter = jest.fn((counter) => counter);
const mockCountFormattedMessageTokens = jest.fn(
  (message) => JSON.stringify(message?.content ?? '').length,
);
const mockFormatAgentMessages = jest.fn(() => ({
  messages: [],
  indexTokenCountMap: {},
  summary: undefined,
  boundaryTokenAdjustment: undefined,
}));
const mockFormatInstructions = jest.fn().mockResolvedValue('');

jest.mock('@librechat/agents', () => ({
  ...jest.requireActual('@librechat/agents'),
  createMetadataAggregator: () => ({ handleLLMEnd: jest.fn(), collected: [] }),
  formatAgentMessages: (...args) => mockFormatAgentMessages(...args),
}));

jest.mock('@librechat/api', () => ({
  ...jest.requireActual('@librechat/api'),
  checkAccess: jest.fn(),
  withRetainedAnswerTokenCounter: (...args) => mockRuntimeCounter(...args),
  prepareRetainedAnswers: (input) =>
    jest.requireActual('@librechat/api').prepareRetainedAnswers({
      ...input,
      countTokens: (text) => mockCountFormattedMessageTokens({ role: 'user', content: text }),
    }),
  createRun: (...args) => mockCreateRun(...args),
  countFormattedMessageTokens: (...args) => mockCountFormattedMessageTokens(...args),
  countTokens: jest.fn((text) => Math.ceil(String(text ?? '').length / 4)),
  createCachedTokenCounter: jest.fn(async () => mockCountFormattedMessageTokens),
  getAgentCheckpointer: jest.fn(),
  hasDurableAgentInterruptCheckpoint: jest.fn().mockResolvedValue(true),
  initializeAgent: jest.fn(),
  isHITLEnabled: jest.fn(() => false),
  loadAgent: jest.fn(),
  maybePrewarmCodeSandbox: jest.fn(),
  requirePrivateTextAdmission: jest.fn().mockResolvedValue(undefined),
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
  getMessages: jest.fn(),
  getRoleByName: jest.fn(),
  getUserMemories: jest.fn(),
  getFormattedMemories: jest.fn(),
  isAgentTriggerPrincipalActive: jest.fn().mockResolvedValue(true),
  spendStructuredTokens: jest.fn(),
  spendTokens: jest.fn(),
  updateBalance: jest.fn(),
}));
jest.mock('~/config', () => ({
  getMCPManager: jest.fn(() => ({ formatInstructionsForContext: mockFormatInstructions })),
}));

const { Constants, EModelEndpoint } = require('librechat-data-provider');
const AgentClient = require('../client');
const { GenerationJobManager } = jest.requireActual('@librechat/api');

const goal = {
  evaluator: { endpoint: 'Box', model: 'qwen', transcriptMaxChars: 4000 },
  maxRelaunches: 50,
  maxDurationMs: 28_800_000,
  maxTurnsWithoutTool: 3,
};

function makeClient(snotraConfig) {
  const client = new AgentClient({
    req: {
      user: { id: 'user-123' },
      body: { endpoint: EModelEndpoint.agents },
      config: { endpoints: { [EModelEndpoint.agents]: {} }, config: { snotra: snotraConfig } },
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

const goalMessage = {
  messageId: 'u1',
  parentMessageId: Constants.NO_PARENT,
  sender: 'User',
  text: '/goal all tests pass',
  isCreatedByUser: true,
};

const { HumanMessage } = require('@langchain/core/messages');

const relaunchMessage = {
  messageId: 'u3',
  parentMessageId: Constants.NO_PARENT,
  sender: 'User',
  text: '↻ Goal — relaunch 1/50: the file holds « un » only\n\nContinue vers l’objectif : all tests pass',
  isCreatedByUser: true,
};

const plainMessage = {
  messageId: 'u1',
  parentMessageId: Constants.NO_PARENT,
  sender: 'User',
  text: 'Je bois mon café sans sucre',
  isCreatedByUser: true,
};

/** Builds the turn, then runs the memory agent the way `chatCompletion` does. */
async function memoryCalls(snotraConfig, rows) {
  const client = makeClient(snotraConfig);
  client.processMemory = jest.fn().mockResolvedValue([]);
  await client.buildMessages(rows, rows[rows.length - 1].messageId, {});
  await client.runMemory([new HumanMessage(rows[rows.length - 1].text)]);
  return client.processMemory.mock.calls.length;
}

describe('AgentClient memory agent on /goal turns', () => {
  afterAll(async () => {
    await GenerationJobManager.destroy();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    mockFormatInstructions.mockResolvedValue('');
  });

  it('does not run the memory agent on the turn that sets a goal', async () => {
    expect(await memoryCalls({ goal }, [goalMessage])).toBe(0);
  });

  it('does not run the memory agent on a goal relaunch', async () => {
    expect(await memoryCalls({ goal }, [relaunchMessage])).toBe(0);
  });

  it('runs the memory agent on an ordinary message', async () => {
    expect(await memoryCalls({ goal }, [plainMessage])).toBe(1);
  });

  it('runs the memory agent on /goal text when the deployment has no goal block', async () => {
    expect(await memoryCalls({}, [goalMessage])).toBe(1);
  });
});
