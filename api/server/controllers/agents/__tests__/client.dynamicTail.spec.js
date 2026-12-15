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
const { getMessages } = require('~/models');
const { getAgentCheckpointer } = require('@librechat/api');
const AgentClient = require('../client');
const { GenerationJobManager } = jest.requireActual('@librechat/api');
const { formatAgentMessages } = jest.requireActual('@librechat/agents');
const { HumanMessage } = jest.requireActual('@librechat/agents/langchain/messages');

const MEMORY_TAIL = '# Existing memory about the user:\n1. [2026-12-14]. Lives in Nantes.';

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

function rows() {
  return [
    {
      messageId: 'u1',
      parentMessageId: Constants.NO_PARENT,
      sender: 'User',
      text: 'first question',
      isCreatedByUser: true,
    },
    {
      messageId: 'a1',
      parentMessageId: 'u1',
      sender: 'Agent',
      isCreatedByUser: false,
      content: [{ type: ContentTypes.TEXT, text: 'first answer' }],
    },
    {
      messageId: 'u2',
      parentMessageId: 'a1',
      sender: 'User',
      text: 'latest question',
      isCreatedByUser: true,
    },
  ];
}

function makeClient(endpoint) {
  const client = new AgentClient({
    req: {
      user: { id: 'user-123' },
      body: { endpoint: EModelEndpoint.agents },
      config: { endpoints: { [EModelEndpoint.agents]: {} } },
    },
    res: {},
    agent: {
      id: 'agent-123',
      endpoint,
      provider: EModelEndpoint.openAI,
      instructions: 'Base agent instructions',
      additional_instructions: MEMORY_TAIL,
      model_parameters: { model: 'Qwen4-35B-A3B' },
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
  client.user = 'user-123';
  client.recordCollectedUsage = jest.fn().mockResolvedValue();
  return client;
}

async function runTurn(client) {
  getMessages.mockResolvedValue(rows());
  const history = await client.loadHistory('convo-123', 'u2');
  const built = await client.buildMessages(history, 'u2', {});
  mockFormatAgentMessages.mockImplementationOnce(formatAgentMessages);
  mockCreateRun.mockResolvedValueOnce({
    Graph: null,
    graphRunnable: { getState: jest.fn().mockResolvedValue({ values: { messages: [] } }) },
    processStream: jest.fn().mockResolvedValue(),
    getCalibrationRatio: jest.fn(() => 0),
    getInterrupt: jest.fn(() => undefined),
  });
  await client.chatCompletion({ payload: built.prompt });
  return mockCreateRun.mock.calls[0][0];
}

describe('AgentClient dynamic system tail', () => {
  afterAll(async () => {
    await GenerationJobManager.destroy();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    mockFormatInstructions.mockResolvedValue('');
  });

  it('sends the dynamic tail of a custom OpenAI-compatible endpoint just before the latest user message', async () => {
    const client = makeClient('Qwen4-35B-A3B');

    const input = await runTurn(client);

    const texts = input.messages.map(contentText);
    expect(texts.at(-1)).toBe('latest question');
    expect(texts.at(-2)).toContain(MEMORY_TAIL);
    expect(texts.at(-2).startsWith('<system_context>')).toBe(true);
    expect(input.indexTokenCountMap[input.messages.length - 2]).toBeGreaterThan(0);
    expect(input.agents[0].additional_instructions ?? '').not.toContain(MEMORY_TAIL);
  });

  it('keeps the tail in the system instructions of the native OpenAI endpoint', async () => {
    const client = makeClient(EModelEndpoint.openAI);

    const input = await runTurn(client);

    expect(input.messages.map(contentText).join('\n')).not.toContain(MEMORY_TAIL);
    expect(input.agents[0].additional_instructions).toContain(MEMORY_TAIL);
  });

  it('keeps the tail in the system instructions of an event-actor turn, whose checkpoint is continued warm', async () => {
    const client = makeClient('Qwen4-35B-A3B');
    client.eventActorInvocationId = 'invocation-123';
    client.eventActorContinuation = 'cold';

    const input = await runTurn(client);

    expect(input.messages.map(contentText).join('\n')).not.toContain(MEMORY_TAIL);
    expect(input.agents[0].additional_instructions).toContain(MEMORY_TAIL);
  });

  it('keeps the tail in the system instructions of a run with several agents', async () => {
    const client = makeClient('Qwen4-35B-A3B');
    client.agentConfigs = new Map([
      [
        'agent-456',
        {
          id: 'agent-456',
          endpoint: 'Qwen4-35B-A3B',
          provider: EModelEndpoint.openAI,
          instructions: 'Second agent instructions',
          model_parameters: { model: 'Qwen4-35B-A3B' },
          tools: [],
        },
      ],
    ]);

    const input = await runTurn(client);

    expect(input.messages.map(contentText).join('\n')).not.toContain(MEMORY_TAIL);
    expect(input.agents[0].additional_instructions).toContain(MEMORY_TAIL);
  });

  describe('resuming a paused run', () => {
    async function resume(checkpointMessages) {
      const client = makeClient('Qwen4-35B-A3B');
      const job = await GenerationJobManager.createJob('convo-123', 'user-123', 'convo-123');
      client.jobCreatedAt = job.createdAt;
      getAgentCheckpointer.mockResolvedValue({
        getTuple: jest.fn().mockResolvedValue({
          checkpoint: { channel_values: { messages: checkpointMessages } },
        }),
      });
      mockCreateRun.mockResolvedValueOnce({
        Graph: null,
        resume: jest.fn().mockResolvedValue(),
        processStream: jest.fn().mockResolvedValue(),
        getCalibrationRatio: jest.fn(() => 0),
        getInterrupt: jest.fn(() => undefined),
      });
      await client.resumeCompletion({ resumeValue: { answer: 'staging' } });
      getAgentCheckpointer.mockReset();
      return mockCreateRun.mock.calls[0][0];
    }

    it('does not put the tail back in the system instructions when the checkpoint holds it', async () => {
      const input = await resume([
        new HumanMessage({
          content: `<system_context>\n${MEMORY_TAIL}\n</system_context>`,
          additional_kwargs: { isMeta: true, source: 'dynamic_context' },
        }),
        new HumanMessage('latest question'),
      ]);

      expect(input.agents[0].additional_instructions ?? '').not.toContain(MEMORY_TAIL);
    });

    it('keeps the tail in the system instructions when the checkpoint does not hold it', async () => {
      const input = await resume([new HumanMessage('latest question')]);

      expect(input.agents[0].additional_instructions).toContain(MEMORY_TAIL);
    });
  });
});
