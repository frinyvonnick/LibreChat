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

jest.mock('~/server/services/Files/images/encode', () => ({
  encodeAndFormat: jest.fn(async (_req, files) => ({
    files,
    image_urls: files.map((file) => ({
      type: 'image_url',
      image_url: { url: `data:${file.type};base64,${file.file_id}` },
    })),
  })),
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

async function runTurn(client, storedRows = rows(), latestMessageId = 'u2') {
  getMessages.mockResolvedValue(storedRows);
  const history = await client.loadHistory('convo-123', latestMessageId);
  /** `sendMessage` keeps the loaded chain for the model-bound projections. */
  client.setModelBoundStoredMessages(history);
  const built = await client.buildMessages(history, latestMessageId, {});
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

  it('keeps the fixed text of the tail in the system instructions', async () => {
    const client = makeClient('Qwen4-35B-A3B');
    client.options.agent.additional_instructions = `Fixed guard.\n\n${MEMORY_TAIL}`;
    client.options.agent.fixedInstructions = ['Fixed guard.'];

    const input = await runTurn(client);

    const texts = input.messages.map(contentText);
    expect(texts.at(-2)).toContain(MEMORY_TAIL);
    expect(texts.at(-2)).not.toContain('Fixed guard.');
    expect(input.agents[0].additional_instructions).toBe('Fixed guard.');
  });

  it('keeps the memory instructions in the system instructions and moves the saved memories', async () => {
    const { memoryInstructions } = jest.requireActual('@librechat/api');
    const client = makeClient('Qwen4-35B-A3B');
    client.options.agent.additional_instructions = undefined;
    client.options.agent.memoryToolsRegistered = true;
    client.memoryContextPromise = Promise.resolve({
      withKeys: '1. Lives in Nantes.',
      withoutKeys: '1. Lives in Nantes.',
    });

    const input = await runTurn(client);

    const texts = input.messages.map(contentText);
    expect(texts.at(-2)).toContain('# Existing memory about the user:\n1. Lives in Nantes.');
    expect(texts.at(-2)).not.toContain(memoryInstructions);
    expect(input.agents[0].additional_instructions).toBe(memoryInstructions);
  });

  it("stores the turn's tail, dated, in the response metadata", async () => {
    const client = makeClient('Qwen4-35B-A3B');
    client.options.req.turnStartedAt = Date.UTC(2026, 11, 15, 8, 0);

    const input = await runTurn(client);

    const tail = input.messages.map(contentText).at(-2);
    expect(tail).toContain(
      'Current date and time (Europe/Paris): Tuesday, 15 December 2026 at 09:00',
    );
    expect(client.buildResponseMetadata()?.dynamicContext).toBe(tail);
  });

  it('puts the stored tail of an earlier turn back before its user message', async () => {
    const client = makeClient('Qwen4-35B-A3B');
    const storedTail = '<system_context>\nEarlier turn tail.\n</system_context>';
    const stored = rows();
    stored[1].metadata = { dynamicContext: storedTail };

    const input = await runTurn(client, stored);

    const texts = input.messages.map(contentText);
    expect(texts.slice(0, 3)).toEqual([storedTail, 'first question', 'first answer']);
    expect(texts.at(-1)).toBe('latest question');
    expect(input.messages[0].additional_kwargs).toMatchObject({ isMeta: true });
  });

  it('does not store a tail for the native OpenAI endpoint', async () => {
    const client = makeClient(EModelEndpoint.openAI);

    await runTurn(client);

    expect(client.buildResponseMetadata()?.dynamicContext).toBeUndefined();
  });

  it('keeps the memory instructions in the system message while no memory is saved yet', async () => {
    const { memoryInstructions } = jest.requireActual('@librechat/api');
    const client = makeClient('Qwen4-35B-A3B');
    client.options.agent.additional_instructions = undefined;
    client.options.agent.memoryToolsRegistered = true;
    client.memoryContextPromise = Promise.resolve({ withKeys: '', withoutKeys: '' });

    const input = await runTurn(client);

    expect(input.agents[0].additional_instructions).toBe(memoryInstructions);
  });

  it('moves the memory instructions with the memories of an agent that cannot use memory', async () => {
    const { memoryInstructions } = jest.requireActual('@librechat/api');
    /** Without memory tools, an empty store is not announced (upstream choice): kept in the
     *  system message, the memory instructions would appear there with the first memory. */
    const client = makeClient('Qwen4-35B-A3B');
    client.options.agent.additional_instructions = undefined;
    client.memoryContextPromise = Promise.resolve({
      withKeys: '1. Lives in Nantes.',
      withoutKeys: '1. Lives in Nantes.',
    });

    const input = await runTurn(client);

    expect(input.agents[0].additional_instructions).toBeUndefined();
    expect(input.messages.map(contentText).at(-2)).toContain(memoryInstructions);
  });

  it("puts the turn's tail on the job, so a stopped response can store it", async () => {
    const client = makeClient('Qwen4-35B-A3B');
    const job = await GenerationJobManager.createJob('stream-stop', 'user-123', 'convo-123');
    client.options.req._resumableStreamId = 'stream-stop';
    client.jobCreatedAt = job.createdAt;

    const input = await runTurn(client);

    const jobData = await GenerationJobManager.getJobStore().getJob('stream-stop');
    expect(jobData?.dynamicContext).toBe(input.messages.map(contentText).at(-2));
  });

  it('starts the second of two turns with the messages of the first, tail included', async () => {
    const first = makeClient('Qwen4-35B-A3B');
    first.options.req.turnStartedAt = Date.UTC(2026, 11, 15, 8, 0);
    const firstInput = await runTurn(first);
    const firstMessages = firstInput.messages.map(contentText);
    const metadata = first.buildResponseMetadata();
    mockCreateRun.mockClear();

    const second = makeClient('Qwen4-35B-A3B');
    second.options.req.turnStartedAt = Date.UTC(2026, 11, 15, 9, 0);
    const storedRows = [
      ...rows(),
      {
        messageId: 'a2',
        parentMessageId: 'u2',
        sender: 'Agent',
        isCreatedByUser: false,
        content: [{ type: ContentTypes.TEXT, text: 'second answer' }],
        metadata,
      },
      {
        messageId: 'u3',
        parentMessageId: 'a2',
        sender: 'User',
        text: 'third question',
        isCreatedByUser: true,
      },
    ];
    const secondInput = await runTurn(second, storedRows, 'u3');

    const secondMessages = secondInput.messages.map(contentText);
    expect(secondMessages.slice(0, firstMessages.length + 1)).toEqual([
      ...firstMessages,
      'second answer',
    ]);
    expect(secondMessages.at(-2)).toContain('at 10:00');
    expect(secondMessages.at(-1)).toBe('third question');
  });

  it('leaves an image sent on an earlier turn on its message, so the next turn starts with the previous one', async () => {
    const { getFiles } = require('~/models');
    /** Copied into the code space when it was sent: `getUserCodeFiles` brings it back with
     *  the files of every later turn. */
    const image = {
      user: 'user-123',
      file_id: 'image-1',
      filename: 'photo.png',
      filepath: '/uploads/photo.png',
      type: 'image/png',
      bytes: 128,
      source: 'local',
      llmDeliveryPath: 'provider',
      codeEnvRef: { kind: 'user', id: 'session-1', storage_session_id: 'storage-1' },
    };
    getFiles.mockResolvedValue([image]);
    /** Fresh rows for each turn, as the database gives them. */
    const withImage = () => {
      const stored = rows();
      stored[2].files = [{ file_id: image.file_id }];
      return stored;
    };
    const snapshot = (message) => ({ type: message.getType(), content: message.content });

    const first = makeClient('Qwen4-35B-A3B');
    first.options.req.turnStartedAt = Date.UTC(2026, 11, 15, 8, 0);
    first.options.resendFiles = true;
    first.options.attachments = [image];
    first.options.currentRequestFileIds = [image.file_id];
    const firstInput = await runTurn(first, withImage());
    const firstMessages = firstInput.messages.map(snapshot);
    const metadata = first.buildResponseMetadata();
    mockCreateRun.mockClear();

    const second = makeClient('Qwen4-35B-A3B');
    second.options.req.turnStartedAt = Date.UTC(2026, 11, 15, 9, 0);
    second.options.resendFiles = true;
    second.options.attachments = [image];
    second.options.currentRequestFileIds = [];
    const storedRows = [
      ...withImage(),
      {
        messageId: 'a2',
        parentMessageId: 'u2',
        sender: 'Agent',
        isCreatedByUser: false,
        content: [{ type: ContentTypes.TEXT, text: 'second answer' }],
        metadata,
      },
      {
        messageId: 'u3',
        parentMessageId: 'a2',
        sender: 'User',
        text: 'third question',
        isCreatedByUser: true,
      },
    ];
    const secondInput = await runTurn(second, storedRows, 'u3');
    getFiles.mockReset();

    const secondMessages = secondInput.messages.map(snapshot);
    expect(JSON.stringify(firstMessages.at(-1))).toContain('image-1');
    expect(secondMessages.slice(0, firstMessages.length)).toEqual(firstMessages);
    expect(JSON.stringify(secondMessages.at(-1))).not.toContain('image-1');
    expect(contentText(secondInput.messages.at(-1))).toBe('third question');
  });

  it('sends the retained answers in the stored tail, so the next turn starts with the previous one', async () => {
    const answerLine = 'Q: Which environment should I deploy to?\nA: staging';
    /** Fresh rows for each turn, as the database gives them; the first answer asked a question. */
    const answered = () => {
      const stored = rows();
      stored[1].content.push({
        type: ContentTypes.TOOL_CALL,
        tool_call: {
          id: 'tc-1',
          name: 'ask_user_question',
          args: JSON.stringify({ question: 'Which environment should I deploy to?' }),
          output: 'staging',
          progress: 1,
        },
      });
      return stored;
    };

    const first = makeClient('Qwen4-35B-A3B');
    first.options.req.turnStartedAt = Date.UTC(2026, 11, 15, 8, 0);
    const firstInput = await runTurn(first, answered());
    const firstMessages = firstInput.messages.map(contentText);
    const metadata = first.buildResponseMetadata();
    mockCreateRun.mockClear();

    const second = makeClient('Qwen4-35B-A3B');
    second.options.req.turnStartedAt = Date.UTC(2026, 11, 15, 9, 0);
    const storedRows = [
      ...answered(),
      {
        messageId: 'a2',
        parentMessageId: 'u2',
        sender: 'Agent',
        isCreatedByUser: false,
        content: [{ type: ContentTypes.TEXT, text: 'second answer' }],
        metadata,
      },
      {
        messageId: 'u3',
        parentMessageId: 'a2',
        sender: 'User',
        text: 'third question',
        isCreatedByUser: true,
      },
    ];
    const secondInput = await runTurn(second, storedRows, 'u3');

    expect(firstMessages.at(-2)).toContain(answerLine);
    expect(metadata.dynamicContext).toContain(answerLine);
    expect(firstMessages.filter((text) => text.includes(answerLine))).toHaveLength(1);
    const secondMessages = secondInput.messages.map(contentText);
    expect(secondMessages.slice(0, firstMessages.length)).toEqual(firstMessages);
    expect(secondMessages.at(-2)).toContain(answerLine);
    expect(secondMessages.at(-1)).toBe('third question');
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
      resumed = client;
      return mockCreateRun.mock.calls[0][0];
    }
    /** @type {AgentClient | undefined} */
    let resumed;

    it('does not put the tail back in the system instructions when the checkpoint holds it', async () => {
      const input = await resume([
        new HumanMessage({
          content: `<system_context>\n${MEMORY_TAIL}\n</system_context>`,
          additional_kwargs: { isMeta: true, source: 'dynamic_context' },
        }),
        new HumanMessage('latest question'),
      ]);

      expect(input.agents[0].additional_instructions ?? '').not.toContain(MEMORY_TAIL);
      /** The resumed response stores the tail its turn was sent with. */
      expect(resumed.buildResponseMetadata()?.dynamicContext).toBe(
        `<system_context>\n${MEMORY_TAIL}\n</system_context>`,
      );
    });

    it('keeps the tail in the system instructions when the checkpoint does not hold it', async () => {
      const input = await resume([new HumanMessage('latest question')]);

      expect(input.agents[0].additional_instructions).toContain(MEMORY_TAIL);
    });

    it('gives the resumed turn the system instructions of the paused one, memory instructions included', async () => {
      const { checkAccess } = require('@librechat/api');
      checkAccess.mockResolvedValue(true);
      const paused = makeClient('Qwen4-35B-A3B');
      paused.options.req.config.memory = {};
      paused.options.agent.additional_instructions = undefined;
      paused.options.agent.memoryToolsRegistered = true;
      paused.memoryContextPromise = Promise.resolve({
        withKeys: '1. Lives in Nantes.',
        withoutKeys: '1. Lives in Nantes.',
      });
      const pausedInput = await runTurn(paused);
      const pausedMessages = pausedInput.messages;
      const pausedAgent = pausedInput.agents[0];
      mockCreateRun.mockClear();

      const client = makeClient('Qwen4-35B-A3B');
      client.options.req.config.memory = {};
      client.options.agent.additional_instructions = undefined;
      client.options.agent.memoryToolsRegistered = true;
      const job = await GenerationJobManager.createJob('convo-123', 'user-123', 'convo-123');
      client.jobCreatedAt = job.createdAt;
      getAgentCheckpointer.mockResolvedValue({
        getTuple: jest.fn().mockResolvedValue({
          checkpoint: { channel_values: { messages: pausedMessages } },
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
      checkAccess.mockReset();
      const resumedAgent = mockCreateRun.mock.calls[0][0].agents[0];

      expect(pausedAgent.additional_instructions).toContain('Persistent memory is available');
      expect(resumedAgent.instructions).toBe(pausedAgent.instructions);
      expect(resumedAgent.additional_instructions).toBe(pausedAgent.additional_instructions);
    });
  });

  it('keeps the memory instructions in the system message when the memory read fails', async () => {
    const { memoryInstructions } = jest.requireActual('@librechat/api');
    const client = makeClient('Qwen4-35B-A3B');
    client.options.agent.additional_instructions = undefined;
    client.options.agent.memoryToolsRegistered = true;
    client.memoryContextPromise = Promise.resolve({
      withKeys: undefined,
      withoutKeys: undefined,
      readFailed: true,
    });

    const input = await runTurn(client);

    expect(input.agents[0].additional_instructions).toBe(memoryInstructions);
  });
});
