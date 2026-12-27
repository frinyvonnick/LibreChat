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

const question = 'Voici un CSV. Donne la somme de la colonne quantite.';
const note = 'Attached files: "ventes.csv" (file_id: file-csv)';

async function userTexts(client, rows) {
  const built = await client.buildMessages(rows, rows[rows.length - 1].messageId, {});
  return built.prompt.filter((message) => message.role === 'user').map(contentText);
}

/** Recette du 27/12 : un CSV livré par outil seulement ne laissait aucune trace dans le prompt,
 *  et Snotra répondait une fois sur trois qu'aucun fichier n'était joint. */
describe('AgentClient attached files note', () => {
  afterAll(async () => {
    await GenerationJobManager.destroy();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    mockFormatInstructions.mockResolvedValue('');
  });

  it('names the file of the current turn in the user message sent to the model', async () => {
    const client = makeClient();
    client.message_file_map = {
      u1: [
        {
          file_id: 'file-csv',
          filename: 'ventes.csv',
          type: 'text/csv',
          bytes: 65,
          llmDeliveryPath: 'none',
        },
      ],
    };

    const [text] = await userTexts(client, [
      {
        messageId: 'u1',
        parentMessageId: Constants.NO_PARENT,
        sender: 'User',
        text: question,
        isCreatedByUser: true,
      },
    ]);

    expect(text).toBe(`${question}\n\n${note}`);
  });

  it('sends the same user message once it is history', async () => {
    const rows = [
      {
        messageId: 'u1',
        parentMessageId: Constants.NO_PARENT,
        sender: 'User',
        text: question,
        isCreatedByUser: true,
        files: [{ file_id: 'file-csv', filename: 'ventes.csv', type: 'text/csv' }],
      },
      {
        messageId: 'a1',
        parentMessageId: 'u1',
        sender: 'Agent',
        isCreatedByUser: false,
        content: [{ type: ContentTypes.TEXT, text: '100' }],
        tokenCount: 3,
      },
      {
        messageId: 'u2',
        parentMessageId: 'a1',
        sender: 'User',
        text: 'merci',
        isCreatedByUser: true,
      },
    ];

    const [first, latest] = await userTexts(makeClient(), rows);

    expect(first).toBe(`${question}\n\n${note}`);
    expect(latest).toBe('merci');
  });

  it('names each turn its own files, in order, from the history and from the current turn', async () => {
    const client = makeClient();
    client.message_file_map = {
      u2: [{ file_id: 'file-c', filename: 'c.csv', type: 'text/csv', bytes: 5 }],
    };
    const rows = [
      {
        messageId: 'u1',
        parentMessageId: Constants.NO_PARENT,
        sender: 'User',
        text: question,
        isCreatedByUser: true,
        files: [
          { file_id: 'file-a', filename: 'a.csv', type: 'text/csv' },
          { file_id: 'file-b', filename: 'b.csv', type: 'text/csv' },
        ],
      },
      {
        messageId: 'a1',
        parentMessageId: 'u1',
        sender: 'Agent',
        isCreatedByUser: false,
        content: [{ type: ContentTypes.TEXT, text: '100' }],
        tokenCount: 3,
      },
      {
        messageId: 'u2',
        parentMessageId: 'a1',
        sender: 'User',
        text: 'et celui-ci ?',
        isCreatedByUser: true,
      },
    ];

    const [first, latest] = await userTexts(client, rows);

    expect(first).toBe(
      `${question}\n\nAttached files: "a.csv" (file_id: file-a), "b.csv" (file_id: file-b)`,
    );
    expect(latest).toBe('et celui-ci ?\n\nAttached files: "c.csv" (file_id: file-c)');
  });

  it('writes the same note in the memory copy, which leaves out the file context', async () => {
    const client = makeClient();

    await userTexts(client, [
      {
        messageId: 'u1',
        parentMessageId: Constants.NO_PARENT,
        sender: 'User',
        text: question,
        isCreatedByUser: true,
        fileContext: 'quantite\n100',
        files: [{ file_id: 'file-csv', filename: 'ventes.csv', type: 'text/csv' }],
      },
    ]);

    expect(contentText(client.memoryPayload[0])).toBe(`${question}\n\n${note}`);
  });

  it('leaves a user message without files as typed', async () => {
    const [text] = await userTexts(makeClient(), [
      {
        messageId: 'u1',
        parentMessageId: Constants.NO_PARENT,
        sender: 'User',
        text: question,
        isCreatedByUser: true,
      },
    ]);

    expect(text).toBe(question);
  });
});
