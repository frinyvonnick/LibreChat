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

/**
 * Fork (snotra): a run paused on an approval card resumes with the conversation summary its
 * paused turn ran with. The SDK keeps the summary out of the checkpoint and puts it back in front
 * of the history at each model call; without it, the resumed request loses that message and the
 * provider cache restarts after the system message.
 */
const { Constants, ContentTypes, EModelEndpoint } = require('librechat-data-provider');
const { getMessages } = require('~/models');
const { getAgentCheckpointer } = require('@librechat/api');
const { asTurn } = require('../../../../test/helpers/turn');
const { readPausedSummary } = require('../pausedSummary');
const AgentClient = require('../client');
const { GenerationJobManager, toClientPendingAction } = jest.requireActual('@librechat/api');
const { HumanMessage } = jest.requireActual('@librechat/agents/langchain/messages');

const SUMMARY = { text: 'Summary of the conversation so far.', tokenCount: 9 };

function rows() {
  return [
    {
      messageId: 'u1',
      parentMessageId: Constants.NO_PARENT,
      sender: 'User',
      text: 'remove the build folder',
      isCreatedByUser: true,
    },
  ];
}

function makeClient(conversationId) {
  const client = new AgentClient({
    req: {
      ...asTurn({ streamId: conversationId }),
      user: { id: 'user-123' },
      body: { endpoint: EModelEndpoint.agents },
      config: { endpoints: { [EModelEndpoint.agents]: {} } },
    },
    res: {},
    agent: {
      id: 'agent-123',
      endpoint: 'Qwen4-35B-A3B',
      provider: EModelEndpoint.openAI,
      instructions: 'Base agent instructions',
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
  client.conversationId = conversationId;
  client.responseMessageId = 'response-123';
  client.maxContextTokens = 4096;
  client.user = 'user-123';
  client.recordCollectedUsage = jest.fn().mockResolvedValue();
  return client;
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

function pausingRun(interrupt, onStream = async () => undefined) {
  return {
    Graph: null,
    graphRunnable: { getState: jest.fn().mockResolvedValue({ values: { messages: [] } }) },
    resume: jest.fn().mockResolvedValue(),
    processStream: jest.fn(onStream),
    getCalibrationRatio: jest.fn(() => 0),
    getInterrupt: jest.fn(() => interrupt),
  };
}

/** What `request.js` does once the unfinished reply is saved: it lifts the pause barrier. */
async function releasePauseBarrier(conversationId) {
  const job = await GenerationJobManager.getJob(conversationId);
  expect(job.status).toBe('requires_action');
  expect(
    await GenerationJobManager.approvals.finishPausePersistence(
      conversationId,
      job.metadata.pendingAction.actionId,
      job.createdAt,
    ),
  ).toBe(true);
}

/** A turn that runs with a conversation summary and pauses on an approval card. */
async function pauseOnApprovalCard(conversationId, compactedSummary) {
  const client = makeClient(conversationId);
  const job = await GenerationJobManager.createJob(conversationId, 'user-123', conversationId);
  client.jobCreatedAt = job.createdAt;
  getMessages.mockResolvedValue(rows());
  const history = await client.loadHistory(conversationId, 'u1');
  client.setModelBoundStoredMessages(history);
  const built = await client.buildMessages(history, 'u1', {});
  mockFormatAgentMessages.mockReturnValueOnce({
    messages: [new HumanMessage('remove the build folder')],
    indexTokenCountMap: { 0: 5 },
    summary: SUMMARY,
    boundaryTokenAdjustment: undefined,
  });
  mockCreateRun.mockResolvedValueOnce(
    pausingRun(approvalInterrupt(conversationId, 'call-1'), async () => {
      /** A compaction in the middle of the run records its summary in the turn's content. */
      if (compactedSummary != null) {
        client.contentParts.push({
          type: ContentTypes.SUMMARY,
          content: [{ type: ContentTypes.TEXT, text: compactedSummary.text }],
          tokenCount: compactedSummary.tokenCount,
          boundary: { messageId: 'step_summary', contentIndex: 0 },
        });
      }
    }),
  );
  await client.chatCompletion({ payload: built.prompt });
  const pausedInput = mockCreateRun.mock.calls[0][0];
  await releasePauseBarrier(conversationId);
  const pausedJob = await GenerationJobManager.getJob(conversationId);
  return { pausedInput, pausedJob };
}

/** Resumes as `resume.js` does, from the pending action stored on the job. */
async function resumeFrom(conversationId, pausedJob, nextInterrupt) {
  mockCreateRun.mockClear();
  const { pendingAction } = pausedJob.metadata;
  expect(await GenerationJobManager.approvals.resolve(conversationId, pendingAction.actionId)).toBe(
    true,
  );
  const client = makeClient(conversationId);
  client.jobCreatedAt = pausedJob.createdAt;
  getAgentCheckpointer.mockResolvedValue({
    getTuple: jest.fn().mockResolvedValue({
      checkpoint: { channel_values: { messages: [new HumanMessage('remove the build folder')] } },
    }),
  });
  mockCreateRun.mockResolvedValueOnce(pausingRun(nextInterrupt));
  await client.resumeCompletion({
    resumeValue: { 'call-1': { type: 'approve' } },
    initialSummary: readPausedSummary(pendingAction.initialSummary),
  });
  getAgentCheckpointer.mockReset();
  return mockCreateRun.mock.calls[0][0];
}

describe('AgentClient resume after an approval card', () => {
  afterAll(async () => {
    await GenerationJobManager.destroy();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    mockFormatInstructions.mockResolvedValue('');
  });

  it('keeps the conversation summary of the paused turn on its pending action, server side only', async () => {
    const { pausedInput, pausedJob } = await pauseOnApprovalCard('convo-kept');

    expect(pausedInput.initialSummary).toEqual(SUMMARY);
    expect(pausedJob.status).toBe('requires_action');
    expect(pausedJob.metadata.pendingAction.initialSummary).toEqual(SUMMARY);
    expect(toClientPendingAction(pausedJob.metadata.pendingAction)).not.toHaveProperty(
      'initialSummary',
    );
  });

  it('gives the resumed run the conversation summary the paused turn ran with', async () => {
    const { pausedInput, pausedJob } = await pauseOnApprovalCard('convo-resumed');

    const resumedInput = await resumeFrom('convo-resumed', pausedJob, undefined);

    expect(resumedInput.initialSummary).toEqual(pausedInput.initialSummary);
    expect(resumedInput.agents[0].instructions).toBe(pausedInput.agents[0].instructions);
  });

  it('stores the summary the run compacted to before the card, not the one it started with', async () => {
    const compacted = { text: 'Summary written while the run went on.', tokenCount: 4 };

    const { pausedJob } = await pauseOnApprovalCard('convo-compacted', compacted);

    expect(pausedJob.metadata.pendingAction.initialSummary).toEqual(compacted);
  });

  it('keeps the summary when the resumed run pauses on a second card', async () => {
    const { pausedJob } = await pauseOnApprovalCard('convo-twice');

    await resumeFrom('convo-twice', pausedJob, approvalInterrupt('convo-twice', 'call-2'));

    const pausedAgain = await GenerationJobManager.getJob('convo-twice');
    expect(pausedAgain.metadata.pendingAction.payload.action_requests[0].tool_call_id).toBe(
      'call-2',
    );
    expect(pausedAgain.metadata.pendingAction.initialSummary).toEqual(SUMMARY);
  });
});
