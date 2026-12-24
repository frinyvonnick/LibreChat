/**
 * Fork (snotra) dynamic-system-tail: what llama-server receives from a custom endpoint run as in
 * production, without `stableContext`. Two turns go through `AgentClient.chatCompletion`, the real
 * `createRun`, the `@librechat/agents` graph and the OpenAI client; a fake endpoint records each
 * request body. The agent's instructions leave in a first system message, the dynamic tail
 * (memories, guard) in a second one, so the chat template can put its tools between the two.
 */

const mockCountFormattedMessageTokens = jest.fn(
  (message) => JSON.stringify(message?.content ?? '').length,
);

jest.mock('@librechat/agents', () => ({
  ...jest.requireActual('@librechat/agents'),
  createMetadataAggregator: () => ({ handleLLMEnd: jest.fn(), collected: [] }),
}));

jest.mock('@librechat/api', () => {
  const actual = jest.requireActual('@librechat/api');
  return {
    ...actual,
    checkAccess: jest.fn(),
    countFormattedMessageTokens: (...args) => mockCountFormattedMessageTokens(...args),
    createCachedTokenCounter: jest.fn(async () => mockCountFormattedMessageTokens),
    getAgentCheckpointer: jest.fn(),
    initializeAgent: jest.fn(),
    isHITLEnabled: jest.fn(() => false),
    loadAgent: jest.fn(),
    maybePrewarmCodeSandbox: jest.fn(),
  };
});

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
  getMCPManager: jest.fn(() => ({ formatInstructionsForContext: jest.fn().mockResolvedValue('') })),
}));

const { Constants, ContentTypes, EModelEndpoint } = require('librechat-data-provider');
const { getMessages } = require('~/models');
const AgentClient = require('../client');
const { GenerationJobManager } = jest.requireActual('@librechat/api');

/**
 * Stands for llama-server: records the body of each chat-completions request exactly as the
 * OpenAI client sends it, and streams one text reply.
 */
function createRecordingEndpoint(reply) {
  const requests = [];
  const fetch = async (_url, init) => {
    requests.push(JSON.parse(String(init.body)));
    const chunk = (delta, finish) =>
      `data: ${JSON.stringify({
        id: 'chatcmpl-1',
        object: 'chat.completion.chunk',
        created: 0,
        model: 'Qwen4-35B-A3B',
        choices: [{ index: 0, delta, finish_reason: finish }],
      })}\n\n`;
    const body = `${chunk({ role: 'assistant', content: reply }, null)}${chunk({}, 'stop')}data: [DONE]\n\n`;
    return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  };
  return { requests, fetch };
}

const CUSTOM_ENDPOINT = 'Qwen4-35B-A3B';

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

function makeClient({ turnStartedAt, memories, fetch }) {
  const client = new AgentClient({
    req: {
      user: { id: 'user-123' },
      body: { endpoint: EModelEndpoint.agents, timezone: 'Europe/Paris' },
      config: {
        endpoints: {
          [EModelEndpoint.agents]: {},
        },
      },
      turnStartedAt,
    },
    res: {},
    agent: {
      id: 'agent-123',
      endpoint: CUSTOM_ENDPOINT,
      provider: EModelEndpoint.openAI,
      model: CUSTOM_ENDPOINT,
      instructions: 'You are Snotra.',
      additional_instructions: 'Fixed guard.',
      memoryToolsRegistered: true,
      model_parameters: {
        model: CUSTOM_ENDPOINT,
        apiKey: 'not-a-key',
        configuration: { baseURL: 'http://llama-server.invalid/v1', fetch },
      },
      maxContextTokens: 100_000,
      toolContextMap: {},
      dynamicToolContextMap: {},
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
  client.responseMessageId = `response-${turnStartedAt}`;
  client.maxContextTokens = 100_000;
  client.user = 'user-123';
  client.recordCollectedUsage = jest.fn().mockResolvedValue();
  client.memoryContextPromise = Promise.resolve({ withKeys: memories, withoutKeys: memories });
  return client;
}

async function playTurn({ storedRows, latestMessageId, turnStartedAt, memories, reply }) {
  const endpoint = createRecordingEndpoint(reply);
  const client = makeClient({ turnStartedAt, memories, fetch: endpoint.fetch });
  getMessages.mockResolvedValue(storedRows);
  const history = await client.loadHistory('convo-123', latestMessageId);
  client.setModelBoundStoredMessages(history);
  const built = await client.buildMessages(history, latestMessageId, {});
  await client.chatCompletion({ payload: built.prompt });
  return { requests: endpoint.requests, metadata: client.buildResponseMetadata() };
}

const at = (hour) => Date.UTC(2026, 11, 15, hour, 0);
const iso = (hour) => new Date(at(hour)).toISOString();

describe('the dynamic tail in a system message of its own (snotra)', () => {
  afterAll(async () => {
    await GenerationJobManager.destroy();
  });

  it('sends the instructions, then the memories, as two system messages, the first unchanged when the memories change', async () => {
    const firstRows = [user('u1', Constants.NO_PARENT, 'first question', iso(8))];
    const first = await playTurn({
      storedRows: firstRows,
      latestMessageId: 'u1',
      turnStartedAt: at(8),
      memories: '1. Lives in Nantes.',
      reply: 'first answer',
    });
    const second = await playTurn({
      storedRows: [
        ...firstRows,
        answer('a1', 'u1', 'first answer', first.metadata),
        user('u2', 'a1', 'second question', iso(9)),
      ],
      latestMessageId: 'u2',
      turnStartedAt: at(9),
      memories: '1. Lives in Nantes.\n\n2. Has a cat.',
      reply: 'second answer',
    });

    expect(first.requests).toHaveLength(1);
    expect(second.requests).toHaveLength(1);
    const [stable, tail, question] = first.requests[0].messages;
    expect(stable).toEqual({ role: 'system', content: 'You are Snotra.' });
    expect(tail.role).toBe('system');
    expect(tail.content).toMatch(/^Fixed guard\.[\s\S]*Lives in Nantes\./);
    expect(question).toMatchObject({ role: 'user' });

    const next = second.requests[0].messages;
    expect(JSON.stringify(next[0])).toBe(JSON.stringify(stable));
    expect(next[1].role).toBe('system');
    expect(next[1].content).toContain('Has a cat.');
    expect(next.slice(2).map((message) => message.role)).toEqual(['user', 'assistant', 'user']);
  });
});
