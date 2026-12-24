/**
 * Fork (snotra): the prompt cache of a custom OpenAI-compatible endpoint (llama.cpp), which reuses
 * the longest common prefix of two requests. `packages/api/src/snotra/promptCache.ts`.
 */
const mockCreateRun = jest.fn();
const mockBuildAgentScopedContext = jest.fn(async () => new Map());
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
  buildAgentScopedContext: (...args) => mockBuildAgentScopedContext(...args),
  withRetainedAnswerTokenCounter: (...args) => mockRuntimeCounter(...args),
  prepareRetainedAnswers: (input) =>
    jest.requireActual('@librechat/api').prepareRetainedAnswers({
      ...input,
      countTokens: (text) => mockCountFormattedMessageTokens({ role: 'user', content: text }),
    }),
  createRun: (...args) => mockCreateRun(...args),
  createRunLoop: (graph) =>
    jest.requireActual('@librechat/api').createRunLoop(graph, { createRun: mockCreateRun }),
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

const { Constants, ContentTypes, EModelEndpoint, ErrorTypes } = require('librechat-data-provider');
const { getMessages } = require('~/models');
const AgentClient = require('../client');
const { getAgentCheckpointer } = require('@librechat/api');
const { GenerationJobManager, memoryInstructions, toClientPendingAction, updateChatTurnState } =
  jest.requireActual('@librechat/api');
const { formatAgentMessages } = jest.requireActual('@librechat/agents');

const CUSTOM_ENDPOINT = 'Qwen4-35B-A3B';
const MEMORY = '1. [2026-12-14]. Lives in Nantes.';

/** The turn's context the user message starts with (`snotra/promptCache.ts`). */
function turnContextOf(message) {
  return message?.additional_kwargs?.snotra_turn_context;
}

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

function user(messageId, parentMessageId, text, createdAt) {
  return { messageId, parentMessageId, sender: 'User', text, isCreatedByUser: true, createdAt };
}

function answer(messageId, parentMessageId, text, metadata) {
  return {
    messageId,
    parentMessageId,
    sender: 'Agent',
    isCreatedByUser: false,
    content: [{ type: ContentTypes.TEXT, text }],
    ...(metadata ? { metadata } : {}),
  };
}

const FIRST_TURN = Date.UTC(2026, 11, 15, 8, 0);
const SECOND_TURN = Date.UTC(2026, 11, 15, 9, 0);
const THIRD_TURN = Date.UTC(2026, 11, 15, 10, 0);

function rows() {
  return [
    user('u1', Constants.NO_PARENT, 'first question', new Date(FIRST_TURN).toISOString()),
    answer('a1', 'u1', 'first answer'),
    user('u2', 'a1', 'latest question'),
  ];
}

function makeClient({ endpoint = CUSTOM_ENDPOINT, stableContext = true, memories } = {}) {
  const client = new AgentClient({
    req: {
      user: { id: 'user-123' },
      body: { endpoint: EModelEndpoint.agents },
      config: {
        endpoints: {
          [EModelEndpoint.agents]: stableContext
            ? { promptCache: { stableContext: true }, promptMessageTimestamps: true }
            : {},
        },
      },
      turnStartedAt: SECOND_TURN,
    },
    res: {},
    agent: {
      id: 'agent-123',
      endpoint,
      provider: EModelEndpoint.openAI,
      instructions: 'Base agent instructions',
      additional_instructions: 'Fixed guard.',
      memoryToolsRegistered: true,
      model_parameters: { model: CUSTOM_ENDPOINT },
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
  client.memoryContextPromise = Promise.resolve(
    memories ?? { withKeys: MEMORY, withoutKeys: MEMORY },
  );
  return client;
}

function fakeRun() {
  return {
    Graph: null,
    graphRunnable: { getState: jest.fn().mockResolvedValue({ values: { messages: [] } }) },
    processStream: jest.fn().mockResolvedValue(),
    getCalibrationRatio: jest.fn(() => 0),
    getInterrupt: jest.fn(() => undefined),
  };
}

async function runTurn(client, storedRows = rows(), latestMessageId = 'u2') {
  getMessages.mockResolvedValue(storedRows);
  const history = await client.loadHistory('convo-123', latestMessageId);
  client.setModelBoundStoredMessages(history);
  const built = await client.buildMessages(history, latestMessageId, {});
  mockFormatAgentMessages.mockImplementationOnce(formatAgentMessages);
  mockCreateRun.mockResolvedValueOnce(fakeRun());
  await client.chatCompletion({ payload: built.prompt });
  return mockCreateRun.mock.calls.at(-1)[0];
}

/** The interrupt the SDK raises when a tool call waits on its approval card. */
function approvalInterrupt(conversationId, toolCallId) {
  return {
    interruptId: `interrupt-${toolCallId}`,
    threadId: conversationId,
    payload: {
      type: 'tool_approval',
      action_requests: [
        { tool_call_id: toolCallId, name: 'bash', arguments: { command: 'rm -rf build' } },
      ],
      review_configs: [{ tool_call_id: toolCallId, allowed_decisions: ['approve', 'reject'] }],
    },
  };
}

/** A turn of a conversation without `stableContext` that stops on an approval card; returns
 *  the paused run's input and the job as `request.js` leaves it once the reply is saved. */
async function pauseOnApprovalCard(client, conversationId) {
  updateChatTurnState(client.options.req, { streamId: conversationId });
  client.conversationId = conversationId;
  const job = await GenerationJobManager.createJob(conversationId, 'user-123', conversationId);
  client.jobCreatedAt = job.createdAt;
  getMessages.mockResolvedValue(rows());
  const history = await client.loadHistory(conversationId, 'u2');
  client.setModelBoundStoredMessages(history);
  const built = await client.buildMessages(history, 'u2', {});
  mockFormatAgentMessages.mockImplementationOnce(formatAgentMessages);
  mockCreateRun.mockResolvedValueOnce({
    ...fakeRun(),
    getInterrupt: jest.fn(() => approvalInterrupt(conversationId, 'call-1')),
  });
  await client.chatCompletion({ payload: built.prompt });
  const pausedInput = mockCreateRun.mock.calls.at(-1)[0];
  const pausedJob = await GenerationJobManager.getJob(conversationId);
  expect(pausedJob.status).toBe('requires_action');
  expect(
    await GenerationJobManager.approvals.finishPausePersistence(
      conversationId,
      pausedJob.metadata.pendingAction.actionId,
      pausedJob.createdAt,
    ),
  ).toBe(true);
  return { pausedInput, pausedJob: await GenerationJobManager.getJob(conversationId) };
}

describe('AgentClient prompt cache of a custom endpoint (snotra)', () => {
  afterAll(async () => {
    await GenerationJobManager.destroy();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    mockFormatInstructions.mockResolvedValue('');
  });

  it('sends what changes just before the latest user message, the fixed text in the system message', async () => {
    const input = await runTurn(makeClient());

    const latest = contentText(input.messages.at(-1));
    const context = turnContextOf(input.messages.at(-1));
    expect(context.startsWith('<system_context>')).toBe(true);
    expect(latest.startsWith(context)).toBe(true);
    expect(latest).toContain('latest question');
    expect(context).toContain(MEMORY);
    expect(context).toContain(memoryInstructions);
    expect(input.messages.filter((message) => message.getType() === 'human')).toHaveLength(2);
    expect(input.agents[0].additional_instructions).toBe('Fixed guard.');
  });

  it("keeps the agent's context files in the system message, out of the turn's context", async () => {
    const FILE_TEXT = 'Handbook: the office opens at 9.';
    mockBuildAgentScopedContext.mockResolvedValueOnce(new Map([['agent-123', FILE_TEXT]]));
    const client = makeClient();
    const input = await runTurn(client);

    expect(input.agents[0].additional_instructions).toContain(FILE_TEXT);
    expect(client.buildResponseMetadata().dynamicContext).toContain(MEMORY);
    expect(client.buildResponseMetadata().dynamicContext).not.toContain(FILE_TEXT);
  });

  it('gives the same system instructions with or without a saved memory, and when the read fails', async () => {
    const saved = await runTurn(makeClient());
    const empty = await runTurn(makeClient({ memories: { withKeys: '', withoutKeys: '' } }));
    const failed = await runTurn(
      makeClient({ memories: { withKeys: undefined, withoutKeys: undefined, readFailed: true } }),
    );

    expect(empty.agents[0].additional_instructions).toBe(saved.agents[0].additional_instructions);
    expect(failed.agents[0].additional_instructions).toBe(saved.agents[0].additional_instructions);
    expect(saved.agents[0].instructions).toBe(empty.agents[0].instructions);
  });

  it("stores the turn's context in the response metadata, and puts it back before its user message on the next turn", async () => {
    const first = makeClient();
    const firstInput = await runTurn(first);
    const metadata = first.buildResponseMetadata();

    expect(metadata.dynamicContext).toBe(turnContextOf(firstInput.messages.at(-1)));

    const second = makeClient({
      memories: { withKeys: `${MEMORY}\n2. Has a cat.`, withoutKeys: `${MEMORY}\n2. Has a cat.` },
    });
    second.options.req.turnStartedAt = THIRD_TURN;
    const stored = rows();
    stored[2].createdAt = new Date(SECOND_TURN).toISOString();
    const secondInput = await runTurn(
      second,
      [
        ...stored,
        answer('a2', 'u2', 'second answer', metadata),
        user('u3', 'a2', 'third question'),
      ],
      'u3',
    );

    const firstTexts = firstInput.messages.map(contentText);
    const secondTexts = secondInput.messages.map(contentText);
    expect(secondTexts.slice(0, firstTexts.length)).toEqual(firstTexts);
    expect(turnContextOf(secondInput.messages.at(-1))).toContain('Has a cat.');
    /** `promptMessageTimestamps`: each user message says when it was sent, the same on every turn. */
    expect(firstTexts.at(-1)).toContain('Message sent: 2026-12-15');
    expect(secondTexts.at(-1)).toContain('Message sent: 2026-12-15');
    expect(secondInput.agents[0].additional_instructions).toBe(
      firstInput.agents[0].additional_instructions,
    );
  });

  it("puts the turn's context on the job, so a stopped response can store it", async () => {
    const client = makeClient();
    const job = await GenerationJobManager.createJob('stream-stop', 'user-123', 'convo-123');
    updateChatTurnState(client.options.req, { streamId: 'stream-stop' });
    client.jobCreatedAt = job.createdAt;

    const input = await runTurn(client);

    const jobData = await GenerationJobManager.getJobStore().getJob('stream-stop');
    expect(jobData?.dynamicContext).toBe(turnContextOf(input.messages.at(-1)));
  });

  it('sends the retained answers in the stored context, so the next turn starts with the previous one', async () => {
    const answerLine = 'Q: Which environment should I deploy to?\nA: staging';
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

    const first = makeClient();
    const firstInput = await runTurn(first, answered());
    const firstTexts = firstInput.messages.map(contentText);
    const metadata = first.buildResponseMetadata();

    const second = makeClient();
    second.options.req.turnStartedAt = THIRD_TURN;
    const stored = answered();
    stored[2].createdAt = new Date(SECOND_TURN).toISOString();
    const secondInput = await runTurn(
      second,
      [...stored, answer('a2', 'u2', 'second answer', metadata), user('u3', 'a2', 'third')],
      'u3',
    );

    expect(turnContextOf(firstInput.messages.at(-1))).toContain(answerLine);
    expect(firstTexts.filter((text) => text.includes(answerLine))).toHaveLength(1);
    const secondTexts = secondInput.messages.map(contentText);
    expect(secondTexts.slice(0, firstTexts.length)).toEqual(firstTexts);
    expect(turnContextOf(secondInput.messages.at(-1))).toContain(answerLine);
  });

  it('gives a resumed turn the system instructions of the paused one, and stores its context', async () => {
    const FILE_TEXT = 'Handbook: the office opens at 9.';
    mockBuildAgentScopedContext.mockResolvedValue(new Map([['agent-123', FILE_TEXT]]));
    const paused = makeClient();
    const job = await GenerationJobManager.createJob('convo-123', 'user-123', 'convo-123');
    updateChatTurnState(paused.options.req, { streamId: 'convo-123' });
    paused.jobCreatedAt = job.createdAt;
    const pausedInput = await runTurn(paused);
    const pausedContext = turnContextOf(pausedInput.messages.at(-1));

    const resumed = makeClient();
    updateChatTurnState(resumed.options.req, { streamId: 'convo-123' });
    resumed.jobCreatedAt = job.createdAt;
    getAgentCheckpointer.mockResolvedValue({
      getTuple: jest.fn().mockResolvedValue({
        checkpoint: { channel_values: { messages: pausedInput.messages } },
      }),
    });
    mockCreateRun.mockResolvedValueOnce({ ...fakeRun(), resume: jest.fn().mockResolvedValue() });
    await resumed.resumeCompletion({ resumeValue: { answer: 'staging' } });
    const resumedAgent = mockCreateRun.mock.calls.at(-1)[0].agents[0];

    expect(resumedAgent.instructions).toBe(pausedInput.agents[0].instructions);
    expect(resumedAgent.additional_instructions).toBe(
      pausedInput.agents[0].additional_instructions,
    );
    expect(resumedAgent.additional_instructions).toContain(FILE_TEXT);
    expect(pausedContext).not.toContain(FILE_TEXT);
    mockBuildAgentScopedContext.mockResolvedValue(new Map());
    expect(resumed.buildResponseMetadata()?.dynamicContext).toBe(pausedContext);
  });

  it('leaves an image sent on an earlier turn on its message, so the next turn starts with the previous one', async () => {
    const { getFiles } = require('~/models');
    /** Copied into the code space when it was sent: the code files come back with every turn. */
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
    const withImage = () => {
      const stored = rows();
      stored[2].files = [{ file_id: image.file_id }];
      return stored;
    };
    const snapshot = (message) => ({ type: message.getType(), content: message.content });

    const first = makeClient();
    first.options.resendFiles = true;
    first.options.attachments = [image];
    first.options.currentRequestAttachments = [image];
    const firstInput = await runTurn(first, withImage());
    const firstMessages = firstInput.messages.map(snapshot);
    const metadata = first.buildResponseMetadata();

    const second = makeClient();
    second.options.req.turnStartedAt = THIRD_TURN;
    second.options.resendFiles = true;
    second.options.attachments = [image];
    second.options.currentRequestAttachments = [];
    const stored = withImage();
    stored[2].createdAt = new Date(SECOND_TURN).toISOString();
    const secondInput = await runTurn(
      second,
      [...stored, answer('a2', 'u2', 'second answer', metadata), user('u3', 'a2', 'third')],
      'u3',
    );
    getFiles.mockReset();

    const secondMessages = secondInput.messages.map(snapshot);
    expect(JSON.stringify(firstMessages.at(-1))).toContain('image-1');
    expect(secondMessages.slice(0, firstMessages.length)).toEqual(firstMessages);
    expect(JSON.stringify(secondMessages.at(-1))).not.toContain('image-1');
  });

  describe("an agent's always-apply skill", () => {
    const SKILL_BODY = 'Plan the work, produce it, then have it reviewed.';
    const withSkill = (client) => {
      client.options.agent.alwaysApplySkillPrimes = [
        { name: 'plan-produce-review', body: SKILL_BODY },
      ];
      return client;
    };
    const roleAndText = (message) => `${message.getType()}: ${contentText(message)}`;
    const skillIndexes = (messages) =>
      messages.flatMap((message, index) =>
        contentText(message).includes(SKILL_BODY) ? [index] : [],
      );

    it('stays where the first turn sent it, so the next turn starts with the previous one', async () => {
      const first = withSkill(makeClient());
      const firstInput = await runTurn(first);
      const metadata = first.buildResponseMetadata();

      const second = withSkill(makeClient());
      second.options.req.turnStartedAt = THIRD_TURN;
      const stored = rows();
      stored[2].createdAt = new Date(SECOND_TURN).toISOString();
      const secondInput = await runTurn(
        second,
        [
          ...stored,
          answer('a2', 'u2', 'second answer', metadata),
          user('u3', 'a2', 'third question'),
        ],
        'u3',
      );

      const firstMessages = firstInput.messages.map(roleAndText);
      const secondMessages = secondInput.messages.map(roleAndText);
      expect(skillIndexes(firstInput.messages)).toHaveLength(1);
      expect(skillIndexes(secondInput.messages)).toEqual(skillIndexes(firstInput.messages));
      expect(secondMessages.slice(0, firstMessages.length)).toEqual(firstMessages);
      expect(contentText(secondInput.messages.at(-1))).toContain('third question');
    });

    it('goes just before the latest user message, as upstream sends it, without stableContext', async () => {
      const input = await runTurn(withSkill(makeClient({ stableContext: false })));

      expect(skillIndexes(input.messages)).toEqual([input.messages.length - 2]);
      expect(contentText(input.messages.at(-1))).toContain('latest question');
    });
  });

  describe('a turn resumed after a card, without stableContext', () => {
    const FILE_TEXT = 'Handbook: the office opens at 9.';
    const SECOND_FILE_TEXT = 'Runbook: deploys happen on Tuesdays.';
    const ATTACHED_TEXT = 'Attached report.txt: the build folder holds old artifacts.';
    const LATER_MEMORY = '1. [2026-12-23]. Moved to Rennes.';
    const PAUSED_SECRET = 'sk-paused-run-context-secret';
    const secondAgent = () => ({
      id: 'agent-456',
      endpoint: CUSTOM_ENDPOINT,
      provider: EModelEndpoint.openAI,
      instructions: 'Second agent instructions',
      model_parameters: { model: CUSTOM_ENDPOINT },
      tools: [],
    });

    beforeEach(() => {
      mockBuildAgentScopedContext.mockResolvedValue(
        new Map([
          ['agent-123', FILE_TEXT],
          ['agent-456', SECOND_FILE_TEXT],
        ]),
      );
    });

    afterEach(() => {
      getAgentCheckpointer.mockReset();
      /** A resume the filters refuse leaves its run queued. */
      mockCreateRun.mockReset();
      mockBuildAgentScopedContext.mockResolvedValue(new Map());
    });

    function pausingClient(
      withSecondAgent,
      { memories, attachedText = ATTACHED_TEXT, memoryTools = true } = {},
    ) {
      const client = makeClient({ stableContext: false, memories });
      client.options.agent.memoryToolsRegistered = memoryTools;
      client.contextHandlers = { createContext: async () => attachedText };
      if (withSecondAgent) {
        client.agentConfigs = new Map([['agent-456', secondAgent()]]);
      }
      return client;
    }

    /** Approves the card and resumes as `resume.js` does, the memories changed in the meantime. */
    async function resumeFrom(
      conversationId,
      pausedInput,
      pausedJob,
      { withSecondAgent, nextCard, filters },
    ) {
      mockCreateRun.mockClear();
      const { pendingAction } = pausedJob.metadata;
      expect(
        await GenerationJobManager.approvals.resolve(conversationId, pendingAction.actionId),
      ).toBe(true);
      const resumed = makeClient({
        stableContext: false,
        memories: { withKeys: LATER_MEMORY, withoutKeys: LATER_MEMORY },
      });
      if (withSecondAgent) {
        resumed.agentConfigs = new Map([['agent-456', secondAgent()]]);
      }
      resumed.options.req.config.filters = filters;
      updateChatTurnState(resumed.options.req, { streamId: conversationId });
      resumed.conversationId = conversationId;
      resumed.parentMessageId = 'u2';
      resumed.jobCreatedAt = pausedJob.createdAt;
      getAgentCheckpointer.mockResolvedValue({
        getTuple: jest.fn().mockResolvedValue({
          checkpoint: { channel_values: { messages: pausedInput.messages } },
        }),
      });
      mockCreateRun.mockResolvedValueOnce({
        ...fakeRun(),
        resume: jest.fn().mockResolvedValue(),
        getInterrupt: jest.fn(() =>
          nextCard ? approvalInterrupt(conversationId, 'call-2') : undefined,
        ),
      });
      await resumed.resumeCompletion({
        resumeValue: { 'call-1': { type: 'approve' } },
        runContexts: pendingAction.runContexts,
      });
      return mockCreateRun.mock.calls.at(-1)[0];
    }

    it("gives it the paused turn's system message byte for byte, though the memories changed", async () => {
      const { pausedInput, pausedJob } = await pauseOnApprovalCard(pausingClient(), 'convo-card');
      const pausedSystem = pausedInput.agents[0].additional_instructions;
      expect(pausedSystem).toContain(MEMORY);
      expect(pausedSystem).toContain(ATTACHED_TEXT);
      expect(pausedSystem).toContain(FILE_TEXT);
      const { pendingAction } = pausedJob.metadata;
      expect(pendingAction.runContexts['agent-123'].memories).toContain(MEMORY);
      expect(pendingAction.runContexts['agent-123'].files).toBe(ATTACHED_TEXT);
      expect(toClientPendingAction(pendingAction)).not.toHaveProperty('runContexts');

      const resumedInput = await resumeFrom('convo-card', pausedInput, pausedJob, {});
      const resumedAgent = resumedInput.agents[0];

      expect(resumedAgent.instructions).toBe(pausedInput.agents[0].instructions);
      expect(resumedAgent.additional_instructions).toBe(pausedSystem);
      expect(resumedAgent.additional_instructions).not.toContain(LATER_MEMORY);
    });

    it('gives each agent of the run its own system message back', async () => {
      const { pausedInput, pausedJob } = await pauseOnApprovalCard(
        pausingClient(true),
        'convo-card-agents',
      );
      const pausedSystems = new Map(
        pausedInput.agents.map((agent) => [agent.id, agent.additional_instructions]),
      );
      expect(pausedSystems.get('agent-456')).toContain(SECOND_FILE_TEXT);
      expect(pausedSystems.get('agent-456')).not.toContain(FILE_TEXT);

      const resumedInput = await resumeFrom('convo-card-agents', pausedInput, pausedJob, {
        withSecondAgent: true,
      });

      expect(resumedInput.agents.map((agent) => agent.id).sort()).toEqual([
        'agent-123',
        'agent-456',
      ]);
      for (const agent of resumedInput.agents) {
        expect(agent.additional_instructions).toBe(pausedSystems.get(agent.id));
      }
    });

    it('keeps the run context when the resumed run pauses on a second card', async () => {
      const { pausedInput, pausedJob } = await pauseOnApprovalCard(
        pausingClient(),
        'convo-card-twice',
      );

      await resumeFrom('convo-card-twice', pausedInput, pausedJob, { nextCard: true });

      const pausedAgain = await GenerationJobManager.getJob('convo-card-twice');
      expect(pausedAgain.metadata.pendingAction.payload.action_requests[0].tool_call_id).toBe(
        'call-2',
      );
      expect(pausedAgain.metadata.pendingAction.runContexts?.['agent-123']?.memories).toContain(
        MEMORY,
      );
      expect(pausedAgain.metadata.pendingAction.runContexts).toEqual(
        pausedJob.metadata.pendingAction.runContexts,
      );
    });
    it.each([
      [
        'a memory',
        { memories: { withKeys: PAUSED_SECRET, withoutKeys: PAUSED_SECRET } },
        { memories: { pii: { fields: ['value'], starterPatterns: ['sk_prefix'] } } },
      ],
      [
        "a memory's key",
        {
          memories: {
            withKeys: `1. [2026-12-14]. ["key": "${PAUSED_SECRET}"]. ["value": "Lives in Nantes."]`,
            withoutKeys: MEMORY,
          },
        },
        { memories: { pii: { fields: ['key'], starterPatterns: ['sk_prefix'] } } },
      ],
      [
        "an attached file's text",
        { attachedText: `Attached keys.txt: ${PAUSED_SECRET}` },
        { files: { pii: { fields: ['content'], starterPatterns: ['sk_prefix'] } } },
      ],
    ])(
      'inspects the stored run context again on resume and blocks %s the filters refuse',
      async (label, pausedWith, filters) => {
        const conversationId = `convo-card-filter-${label.replace(/\W+/g, '-')}`;
        const { pausedInput, pausedJob } = await pauseOnApprovalCard(
          pausingClient(false, pausedWith),
          conversationId,
        );
        expect(pausedInput.agents[0].additional_instructions).toContain(PAUSED_SECRET);

        await expect(
          resumeFrom(conversationId, pausedInput, pausedJob, { filters }),
        ).rejects.toMatchObject({
          name: 'ContentFilterError',
          code: ErrorTypes.CONTENT_FILTER_BLOCK,
        });

        expect(mockCreateRun).not.toHaveBeenCalled();
      },
    );

    it("resumes under a memory key rule when the agent's memory block holds no key", async () => {
      // Without memory tools the block holds the values alone, which a key rule never reads.
      const memory = `1. [2026-12-14]. ${PAUSED_SECRET}`;
      const { pausedInput, pausedJob } = await pauseOnApprovalCard(
        pausingClient(false, {
          memories: { withKeys: memory, withoutKeys: memory },
          memoryTools: false,
        }),
        'convo-card-filter-no-keys',
      );
      const resumedInput = await resumeFrom('convo-card-filter-no-keys', pausedInput, pausedJob, {
        filters: { memories: { pii: { fields: ['key'], starterPatterns: ['sk_prefix'] } } },
      });

      expect(resumedInput.agents[0].additional_instructions).toBe(
        pausedInput.agents[0].additional_instructions,
      );
      expect(pausedJob.metadata.pendingAction.runContexts['agent-123'].memoriesHoldKeys).toBe(
        false,
      );
    });
  });

  it.each([
    ['the native OpenAI endpoint', { endpoint: EModelEndpoint.openAI }, undefined],
    ['stableContext off', { stableContext: false }, undefined],
    [
      'an event-actor turn',
      {},
      (client) => {
        client.eventActorInvocationId = 'invocation-123';
        client.eventActorContinuation = 'cold';
      },
    ],
    [
      'a run with several agents',
      {},
      (client) => {
        client.agentConfigs = new Map([
          [
            'agent-456',
            {
              id: 'agent-456',
              endpoint: CUSTOM_ENDPOINT,
              provider: EModelEndpoint.openAI,
              instructions: 'Second agent instructions',
              model_parameters: { model: CUSTOM_ENDPOINT },
              tools: [],
            },
          ],
        ]);
      },
    ],
  ])('keeps the context in the system instructions for %s', async (_name, options, prepare) => {
    const client = makeClient(options);
    prepare?.(client);

    const input = await runTurn(client);

    expect(input.messages.map(contentText).join('\n')).not.toContain(MEMORY);
    expect(input.agents[0].additional_instructions).toContain(MEMORY);
    expect(client.buildResponseMetadata()?.dynamicContext).toBeUndefined();
  });
});
