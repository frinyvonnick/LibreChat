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

const { Constants, ContentTypes, EModelEndpoint } = require('librechat-data-provider');
const AgentClient = require('../client');
const { GenerationJobManager } = jest.requireActual('@librechat/api');

const goal = {
  evaluator: { endpoint: 'Box', model: 'qwen', transcriptMaxChars: 4000 },
  maxRelaunches: 50,
  maxDurationMs: 28_800_000,
  maxTurnsWithoutTool: 3,
};

function contentText(message) {
  const content = message?.content;
  if (typeof content === 'string') {
    return content;
  }
  return (content ?? [])
    .filter((part) => part?.type === ContentTypes.TEXT)
    .map((part) => part.text)
    .join('\n');
}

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

async function userTexts(client, rows) {
  const built = await client.buildMessages(rows, rows[rows.length - 1].messageId, {});
  return built.prompt.filter((message) => message.role === 'user').map(contentText);
}

describe('AgentClient /goal frame', () => {
  afterAll(async () => {
    await GenerationJobManager.destroy();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    mockFormatInstructions.mockResolvedValue('');
  });

  it('tells the model the goal and how it is judged in place of the raw /goal command', async () => {
    const [text] = await userTexts(makeClient({ goal }), [goalMessage]);

    expect(text).not.toContain('/goal all tests pass');
    expect(text).toContain('La personne te fixe un objectif (/goal) : all tests pass');
    expect(text).toContain('ask_user_question');
    expect(text).toContain('3 tours de suite sans appeler d’outil');
    /** The stored message, shown to the person, keeps what they typed. */
    expect(goalMessage.text).toBe('/goal all tests pass');
  });

  it('keeps the same frame on the /goal message once it is history', async () => {
    const rows = [
      goalMessage,
      {
        messageId: 'a1',
        parentMessageId: 'u1',
        sender: 'Agent',
        isCreatedByUser: false,
        content: [{ type: ContentTypes.TEXT, text: 'On it.' }],
        tokenCount: 3,
      },
      {
        messageId: 'u2',
        parentMessageId: 'a1',
        sender: 'User',
        text: 'go on',
        isCreatedByUser: true,
      },
    ];
    const [first, latest] = await userTexts(makeClient({ goal }), rows);

    expect(first).toContain('La personne te fixe un objectif (/goal) : all tests pass');
    expect(latest).toBe('go on');
  });

  it('sends /goal as typed when the deployment has no goal block', async () => {
    const [text] = await userTexts(makeClient({}), [goalMessage]);

    expect(text).toBe('/goal all tests pass');
  });

  it('sends /goal as typed when the goal block says enabled: false', async () => {
    const [text] = await userTexts(makeClient({ goal: { ...goal, enabled: false } }), [
      goalMessage,
    ]);

    expect(text).toBe('/goal all tests pass');
  });
});
