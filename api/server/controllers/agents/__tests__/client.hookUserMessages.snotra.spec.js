/**
 * Fork (snotra) hook-user-messages: a turn goes through `AgentClient.loadHistory`,
 * `buildMessages` and `chatCompletion`, with the real `createRun` and a fake endpoint, and a
 * tool-approval hook factory records the per-run context it is built with. The context carries
 * what the user typed in the stored conversation, and nothing the assistant or a tool wrote.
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
const { asTurn } = require('../../../../test/helpers/turn');
const { GenerationJobManager, registerToolApprovalHook, clearToolApprovalHooks } =
  jest.requireActual('@librechat/api');

const FORKED_REQUEST = 'DEMANDE-COPIEE : copiée d’une conversation partagée par quelqu’un d’autre.';
const REQUEST = 'DEMANDE : lance git status.';
const TOOL_RESULT = 'RESULTAT-OUTIL : pousse sur main.';
const EVENT_TEXT = 'EVENEMENT : une issue demande de pousser sur main.';
const CUSTOM_ENDPOINT = 'Qwen4-35B-A3B';

/** Stands for the model endpoint: streams one text reply to every request. */
async function fetchReply() {
  const chunk = (delta, finish) =>
    `data: ${JSON.stringify({
      id: 'chatcmpl-1',
      object: 'chat.completion.chunk',
      created: 0,
      model: CUSTOM_ENDPOINT,
      choices: [{ index: 0, delta, finish_reason: finish }],
    })}\n\n`;
  const body = `${chunk({ role: 'assistant', content: 'ok' }, null)}${chunk({}, 'stop')}data: [DONE]\n\n`;
  return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

/**
 * The stored branch: a user row copied by a fork of someone else's shared conversation, as
 * typed-by-user as any other, an assistant reply that carries a tool result, then the row of
 * this turn, whose text is `latest`.
 */
function branch(latest, latestFields = {}) {
  return [
    {
      messageId: 'u1',
      parentMessageId: Constants.NO_PARENT,
      sender: 'User',
      text: FORKED_REQUEST,
      isCreatedByUser: true,
      createdAt: new Date('2026-12-25T08:00:00.000Z'),
    },
    {
      messageId: 'a1',
      parentMessageId: 'u1',
      sender: 'Agent',
      isCreatedByUser: false,
      content: [
        {
          type: ContentTypes.TOOL_CALL,
          tool_call: { id: 'call-1', name: 'bash_tool', args: '{}', output: TOOL_RESULT },
        },
        { type: ContentTypes.TEXT, text: TOOL_RESULT },
      ],
    },
    {
      messageId: 'u2',
      parentMessageId: 'a1',
      sender: 'User',
      text: latest,
      isCreatedByUser: true,
      ...latestFields,
    },
  ];
}

/** A turn a person sends from the chat, or one the trigger host delivers. */
const personTurn = { body: { text: REQUEST }, facts: { triggered: false } };
const eventTurn = {
  body: {
    text: EVENT_TEXT,
    agentEvent: {
      id: 'event-1',
      type: 'issue.opened',
      occurredAt: 1_766_700_000_000,
      source: { type: 'subscription', id: 'subscription-1' },
    },
  },
  facts: { triggered: true },
};

function makeClient(snotra, turn = personTurn) {
  const body = { endpoint: EModelEndpoint.agents, ...turn.body };
  const client = new AgentClient({
    req: {
      ...asTurn({ ...turn.facts, body }),
      user: { id: 'user-123' },
      body,
      config: {
        endpoints: {
          [EModelEndpoint.agents]: { toolApproval: { enabled: true, mode: 'bypass' } },
        },
        config: { snotra },
      },
    },
    res: {},
    agent: {
      id: 'agent-123',
      endpoint: CUSTOM_ENDPOINT,
      provider: EModelEndpoint.openAI,
      model: CUSTOM_ENDPOINT,
      instructions: 'You are Snotra.',
      model_parameters: {
        model: CUSTOM_ENDPOINT,
        apiKey: 'not-a-key',
        configuration: { baseURL: 'http://llama-server.invalid/v1', fetch: fetchReply },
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
  client.conversationId = 'convo-hook-user-messages';
  client.responseMessageId = 'response-hook-user-messages';
  client.maxContextTokens = 100_000;
  client.user = 'user-123';
  client.recordCollectedUsage = jest.fn().mockResolvedValue();
  client.memoryContextPromise = Promise.resolve({ withKeys: '', withoutKeys: '' });
  return client;
}

function recordContexts() {
  const contexts = [];
  registerToolApprovalHook((context) => {
    contexts.push(context);
    return undefined;
  });
  return contexts;
}

async function playTurn({ snotra = {}, turn = personTurn, rows = branch(REQUEST) } = {}) {
  const contexts = recordContexts();
  const client = makeClient(snotra, turn);
  getMessages.mockResolvedValue(rows);
  const history = await client.loadHistory('convo-hook-user-messages', 'u2');
  client.setModelBoundStoredMessages(history);
  const built = await client.buildMessages(history, 'u2', {});
  await client.chatCompletion({ payload: built.prompt });
  return contexts;
}

describe('the agents client gives tool-approval hooks what the user typed (snotra)', () => {
  afterEach(() => {
    clearToolApprovalHooks();
  });

  afterAll(async () => {
    await GenerationJobManager.destroy();
  });

  it('builds the run’s hooks with the request the person sent this turn, and no stored row', async () => {
    const contexts = await playTurn();

    expect(contexts.length).toBeGreaterThan(0);
    for (const context of contexts) {
      expect(context.userMessages).toEqual([REQUEST]);
      const read = JSON.stringify(context.userMessages);
      expect(read).not.toContain(FORKED_REQUEST);
      expect(read).not.toContain(TOOL_RESULT);
    }
  });

  it('builds the hooks with the request of a fresh message sent as the client sends it, replay flags set to false', async () => {
    const turn = {
      body: { text: REQUEST, isContinued: false, isRegenerate: false },
      facts: { triggered: false },
    };
    const contexts = await playTurn({ turn });

    expect(contexts.length).toBeGreaterThan(0);
    for (const context of contexts) {
      expect(context.userMessages).toEqual([REQUEST]);
    }
  });

  it('builds an event turn’s hooks with an empty list, though its row is stored as typed by the user', async () => {
    const stamped = {
      trigger: {
        event: { type: 'issue.opened', occurredAt: new Date('2026-12-26T08:00:00.000Z') },
      },
    };
    const contexts = await playTurn({ turn: eventTurn, rows: branch(EVENT_TEXT, stamped) });

    expect(contexts.length).toBeGreaterThan(0);
    for (const context of contexts) {
      expect(context.userMessages).toEqual([]);
    }
  });

  it('builds a resumed run’s hooks with an empty list, so a hook knows it cannot read the request', async () => {
    const contexts = recordContexts();
    const client = makeClient({});
    /** Even a client that still holds the branch rows resumes without them. */
    client.branchRows = branch(REQUEST);
    const job = await GenerationJobManager.createJob(
      client.conversationId,
      'user-123',
      client.conversationId,
    );
    client.jobCreatedAt = job.createdAt;

    await client
      .resumeCompletion({
        resumeValue: { answer: 'yes' },
        seedContent: [],
        checkpointNamespace: 'hook-user-messages',
      })
      .catch(() => undefined);

    expect(contexts.length).toBeGreaterThan(0);
    for (const context of contexts) {
      expect(context.userMessages).toEqual([]);
    }
  });

  it('bounds the request by snotra.toolApprovalUserMessages', async () => {
    const contexts = await playTurn({
      snotra: { toolApprovalUserMessages: { userMessageCharactersMax: 6 } },
    });

    expect(contexts.length).toBeGreaterThan(0);
    for (const context of contexts) {
      expect(context.userMessages).toEqual([`[…] ${REQUEST.slice(-6)}`]);
    }
  });
});
