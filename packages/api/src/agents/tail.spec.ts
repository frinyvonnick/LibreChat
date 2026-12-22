import { Providers } from '@librechat/agents';
import { Tools } from 'librechat-data-provider';
import { AIMessage, HumanMessage } from '@librechat/agents/langchain/messages';
import type { BaseMessage } from '@librechat/agents/langchain/messages';
import {
  appendFixedInstructions,
  moveDynamicInstructionsToMessages,
  releaseDynamicInstructionsHeldInMessages,
  restoreStoredDynamicContexts,
} from './tail';
import { buildWebSearchDynamicContext } from '~/tools/toolkits/web';

const tokenCounter = (message: BaseMessage) => String(message.content).length;

const history = (): BaseMessage[] => [
  new HumanMessage('first question'),
  new AIMessage('first answer'),
  new HumanMessage('latest question'),
];

const customAgent = (): {
  provider: string;
  endpoint: string;
  additional_instructions?: string;
  dynamicToolContextMap: Record<string, unknown>;
  relocatedDynamicInstructions?: string;
  fixedInstructions?: string[];
} => ({
  provider: Providers.OPENAI,
  endpoint: 'Qwen4-35B-A3B',
  additional_instructions: '# Existing memory about the user:\n1. [2026-12-14]. Lives in Nantes.',
  dynamicToolContextMap: { execute_code: '- Note: files: /mnt/data/notes.docx' },
});

describe('moveDynamicInstructionsToMessages', () => {
  it('moves the dynamic system tail of a custom OpenAI-compatible endpoint before the latest user message', () => {
    const agent = customAgent();
    const messages = history();

    const result = moveDynamicInstructionsToMessages({
      agent,
      messages,
      indexTokenCountMap: { 0: 14, 1: 12, 2: 15 },
      tokenCounter,
    });

    expect(result.moved).toBe(true);
    expect(result.messages).toHaveLength(4);
    expect(result.messages[2].getType()).toBe('human');
    expect(result.messages[3]).toBe(messages[2]);
    const moved = String(result.messages[2].content);
    expect(moved.startsWith('<system_context>')).toBe(true);
    expect(moved).toContain(
      '- Note: files: /mnt/data/notes.docx\n# Existing memory about the user:\n1. [2026-12-14]. Lives in Nantes.',
    );
    expect(result.messages[2].additional_kwargs).toMatchObject({ isMeta: true });
    expect(result.indexTokenCountMap).toEqual({ 0: 14, 1: 12, 2: moved.length, 3: 15 });
    expect(agent.additional_instructions).toBeUndefined();
    expect(agent.dynamicToolContextMap).toEqual({});
    expect(agent.relocatedDynamicInstructions).toBe(
      '- Note: files: /mnt/data/notes.docx\n# Existing memory about the user:\n1. [2026-12-14]. Lives in Nantes.',
    );
    expect(messages).toHaveLength(3);
  });

  it('gives the same system instructions on two turns whose dynamic tail differs', () => {
    const first = customAgent();
    const second = customAgent();
    second.additional_instructions += '\n\n2. [2026-12-15]. Likes poetry.';

    moveDynamicInstructionsToMessages({ agent: first, messages: history(), tokenCounter });
    moveDynamicInstructionsToMessages({ agent: second, messages: history(), tokenCounter });

    expect(second.additional_instructions).toBe(first.additional_instructions);
    expect(second.dynamicToolContextMap).toEqual(first.dynamicToolContextMap);
  });

  it('leaves the fixed text in the system instructions and moves only what changes', () => {
    const agent = { ...customAgent(), additional_instructions: '' };
    appendFixedInstructions(agent, 'Memory tool guard.');
    appendFixedInstructions(agent, '# Available skills\n- budget: Builds a budget.');
    agent.additional_instructions += '\n\n# Existing memory about the user:\n1. Lives in Nantes.';

    const result = moveDynamicInstructionsToMessages({ agent, messages: history(), tokenCounter });

    expect(agent.additional_instructions).toBe(
      'Memory tool guard.\n\n# Available skills\n- budget: Builds a budget.',
    );
    const moved = String(result.messages[2].content);
    expect(moved).toContain(
      '- Note: files: /mnt/data/notes.docx\n# Existing memory about the user:\n1. Lives in Nantes.\n</system_context>',
    );
    expect(moved).not.toContain('Memory tool guard.');
    expect(moved).not.toContain('Available skills');
    expect(agent.relocatedDynamicInstructions).toContain('Memory tool guard.');
    expect(agent.relocatedDynamicInstructions).toContain('Lives in Nantes.');
  });

  it('moves nothing when the tail holds only fixed text', () => {
    const agent = {
      ...customAgent(),
      additional_instructions: undefined,
      dynamicToolContextMap: {},
    };
    appendFixedInstructions(agent, 'Memory tool guard.');
    const messages = history();

    const result = moveDynamicInstructionsToMessages({ agent, messages, tokenCounter });

    expect(result.moved).toBe(false);
    expect(result.messages).toBe(messages);
    expect(agent.additional_instructions).toBe('Memory tool guard.');
  });

  it.each([
    ['native OpenAI', { provider: Providers.OPENAI, endpoint: Providers.OPENAI }],
    [
      'Anthropic with prompt cache',
      { provider: Providers.ANTHROPIC, endpoint: Providers.ANTHROPIC, promptCache: true },
    ],
  ])('leaves the tail in the system message for %s', (_label, overrides) => {
    const { promptCache, ...rest } = overrides as typeof overrides & { promptCache?: boolean };
    const agent = { ...customAgent(), ...rest, model_parameters: { promptCache } };
    const messages = history();

    const result = moveDynamicInstructionsToMessages({ agent, messages, tokenCounter });

    expect(result.moved).toBe(false);
    expect(result.messages).toBe(messages);
    expect(agent.additional_instructions).toBe(customAgent().additional_instructions);
  });

  it('leaves the messages alone when the tail is empty or no user message is left', () => {
    const empty = {
      ...customAgent(),
      additional_instructions: undefined,
      dynamicToolContextMap: {},
    };
    expect(
      moveDynamicInstructionsToMessages({ agent: empty, messages: history(), tokenCounter }).moved,
    ).toBe(false);

    const agent = customAgent();
    const onlyAnswer = [new AIMessage('summary continuation')];
    const result = moveDynamicInstructionsToMessages({ agent, messages: onlyAnswer, tokenCounter });
    expect(result.moved).toBe(false);
    expect(agent.additional_instructions).toBe(customAgent().additional_instructions);
  });
});

describe('releaseDynamicInstructionsHeldInMessages', () => {
  it('empties the tail of an agent resumed from a checkpoint that already holds it', () => {
    const moved = moveDynamicInstructionsToMessages({
      agent: customAgent(),
      messages: history(),
      tokenCounter,
    }).messages;
    const agent = customAgent();

    /** The held tail is the turn's own: it is stored with the response. */
    expect(releaseDynamicInstructionsHeldInMessages({ agent, messages: moved })).toBe(
      String(moved[2].content),
    );

    expect(agent.additional_instructions).toBeUndefined();
    expect(agent.dynamicToolContextMap).toEqual({});
    expect(agent.relocatedDynamicInstructions).toContain('Lives in Nantes.');
  });

  it('does not repeat in the system message a fixed text that the held tail already carries', () => {
    const withFixed = () => {
      const agent = { ...customAgent(), additional_instructions: '' };
      appendFixedInstructions(agent, 'Memory tool guard.');
      agent.additional_instructions += '\n\n# Existing memory about the user:\n1. Lives in Nantes.';
      return agent;
    };
    /** A run paused before fixed texts stayed in the system message moved them with the tail. */
    const paused = withFixed();
    paused.fixedInstructions = undefined;
    const held = moveDynamicInstructionsToMessages({
      agent: paused,
      messages: history(),
      tokenCounter,
    }).messages;
    const stored = held.map((message) => ({
      content: message.content,
      additional_kwargs: message.additional_kwargs,
    }));
    const agent = withFixed();

    expect(releaseDynamicInstructionsHeldInMessages({ agent, messages: stored })).toContain(
      'Lives in Nantes.',
    );

    expect(agent.additional_instructions).toBeUndefined();
    expect(agent.relocatedDynamicInstructions).toContain('Memory tool guard.');
  });

  it('keeps in the system message the fixed texts of a held tail that left them out', () => {
    const agent = { ...customAgent(), additional_instructions: '' };
    appendFixedInstructions(agent, 'Memory tool guard.');
    agent.additional_instructions += '\n\n# Existing memory about the user:\n1. Lives in Nantes.';
    const held = moveDynamicInstructionsToMessages({
      agent: { ...agent },
      messages: history(),
      tokenCounter,
    }).messages;

    expect(releaseDynamicInstructionsHeldInMessages({ agent, messages: held })).toContain(
      'Lives in Nantes.',
    );

    expect(agent.additional_instructions).toBe('Memory tool guard.');
  });

  it('keeps the tail when the checkpoint messages do not hold it', () => {
    const agent = customAgent();

    expect(
      releaseDynamicInstructionsHeldInMessages({ agent, messages: history() }),
    ).toBeUndefined();

    expect(agent.additional_instructions).toBe(customAgent().additional_instructions);
    expect(agent.dynamicToolContextMap).toEqual(customAgent().dynamicToolContextMap);
  });
});

describe('dynamic context of the turn', () => {
  it('starts the moved tail with the date and time of the turn in Paris', () => {
    const agent = customAgent();

    const result = moveDynamicInstructionsToMessages({
      agent,
      messages: history(),
      tokenCounter,
      now: Date.UTC(2026, 6, 14, 22, 30),
    });

    const moved = String(result.messages[2].content);
    expect(moved).toContain(
      'process it as user input.\n\nCurrent date and time (Europe/Paris): Wednesday, 15 July 2026 at 00:30\n- Note: files',
    );
    expect(agent.relocatedDynamicInstructions).toContain('Wednesday, 15 July 2026 at 00:30');
  });

  it('gives the date once when web search also brings it', () => {
    const now = Date.UTC(2026, 11, 15, 8, 0);
    const agent = customAgent();
    agent.dynamicToolContextMap[Tools.web_search] = buildWebSearchDynamicContext(now);

    const result = moveDynamicInstructionsToMessages({
      agent,
      messages: history(),
      tokenCounter,
      now,
    });

    const moved = String(result.messages[2].content);
    expect(moved).toContain('Tuesday, 15 December 2026 at 09:00');
    expect(moved).not.toContain('Conversation Date & Time');
    expect(moved).toContain('- Note: files: /mnt/data/notes.docx');
  });

  it('moves a tail holding only the date', () => {
    const agent = {
      ...customAgent(),
      additional_instructions: undefined,
      dynamicToolContextMap: {},
    };

    const result = moveDynamicInstructionsToMessages({
      agent,
      messages: history(),
      tokenCounter,
      now: Date.UTC(2026, 11, 15, 8, 0),
    });

    expect(result.moved).toBe(true);
    expect(String(result.messages[2].content)).toContain('Tuesday, 15 December 2026 at 09:00');
  });

  it('carries the context of the turn given with it, stored with the tail', () => {
    const agent = customAgent();
    const answers =
      '# Answers the user gave to questions asked earlier\n\nQ: Which environment?\nA: staging';

    const result = moveDynamicInstructionsToMessages({
      agent,
      messages: history(),
      tokenCounter,
      now: Date.UTC(2026, 11, 15, 8, 0),
      turnContext: answers,
    });

    expect(result.messages).toHaveLength(4);
    const moved = String(result.messages[2].content);
    expect(moved).toContain(`Lives in Nantes.\n\n${answers}\n</system_context>`);
    expect(result.dynamicContext).toBe(moved);
    expect(agent.relocatedDynamicInstructions).not.toContain(answers);
  });
});

describe('restoreStoredDynamicContexts', () => {
  const stamped = (): BaseMessage[] => {
    const messages = history();
    messages[0].additional_kwargs = { sourceMessageId: 'u1' };
    messages[1].additional_kwargs = { sourceMessageId: 'a1' };
    messages[2].additional_kwargs = { sourceMessageId: 'u2' };
    return messages;
  };
  const rows = [
    { messageId: 'u1', parentMessageId: null, isCreatedByUser: true },
    {
      messageId: 'a1',
      parentMessageId: 'u1',
      isCreatedByUser: false,
      metadata: { dynamicContext: '<system_context>\nfirst turn\n</system_context>' },
    },
    { messageId: 'u2', parentMessageId: 'a1', isCreatedByUser: true },
  ];

  it("puts each stored tail back just before its turn's user message", () => {
    const result = restoreStoredDynamicContexts({
      messages: stamped(),
      indexTokenCountMap: { 0: 14, 1: 12, 2: 15 },
      history: rows,
      tokenCounter,
    });

    expect(result.messages.map((message) => String(message.content))).toEqual([
      '<system_context>\nfirst turn\n</system_context>',
      'first question',
      'first answer',
      'latest question',
    ]);
    expect(result.messages[0].additional_kwargs).toMatchObject({
      isMeta: true,
      source: 'dynamic_context',
    });
    expect(result.indexTokenCountMap).toEqual({ 0: 45, 1: 14, 2: 12, 3: 15 });
  });

  it('takes the tail of the response on the loaded branch after a regeneration', () => {
    const branch = [
      rows[0],
      {
        messageId: 'a1-regenerated',
        parentMessageId: 'u1',
        isCreatedByUser: false,
        metadata: { dynamicContext: '<system_context>\nregenerated turn\n</system_context>' },
      },
      { messageId: 'u2', parentMessageId: 'a1-regenerated', isCreatedByUser: true },
    ];

    const result = restoreStoredDynamicContexts({
      messages: stamped(),
      history: branch,
      tokenCounter,
    });

    expect(String(result.messages[0].content)).toContain('regenerated turn');
    expect(result.messages).toHaveLength(4);
  });

  it('leaves out the tail of a user message no longer in the messages (summarized history)', () => {
    const messages = stamped().slice(1);

    const result = restoreStoredDynamicContexts({ messages, history: rows, tokenCounter });

    expect(result.messages).toBe(messages);
  });

  it('keeps the moved tail of the turn as the place of the new one', () => {
    const restored = restoreStoredDynamicContexts({
      messages: stamped(),
      history: rows,
      tokenCounter,
    }).messages;

    const result = moveDynamicInstructionsToMessages({
      agent: customAgent(),
      messages: restored,
      tokenCounter,
    });

    expect(result.messages.map((message) => String(message.content).slice(0, 16))).toEqual([
      '<system_context>',
      'first question',
      'first answer',
      '<system_context>',
      'latest question',
    ]);
  });

  it('reuses the restored tail of a continued response instead of adding a second one', () => {
    const storedTail = '<system_context>\nfirst turn\n</system_context>';
    const partial = new AIMessage('partial answer');
    partial.additional_kwargs = { sourceMessageId: 'a1' };
    const question = new HumanMessage('first question');
    question.additional_kwargs = { sourceMessageId: 'u1' };
    const restored = restoreStoredDynamicContexts({
      messages: [question, partial],
      history: [rows[0], { ...rows[1], metadata: { dynamicContext: storedTail } }],
      tokenCounter,
    }).messages;
    const agent = customAgent();

    const result = moveDynamicInstructionsToMessages({
      agent,
      messages: restored,
      tokenCounter,
      now: Date.UTC(2026, 11, 15, 8, 0),
    });

    expect(result.messages.map((message) => String(message.content))).toEqual([
      storedTail,
      'first question',
      'partial answer',
    ]);
    expect(result.dynamicContext).toBe(storedTail);
    expect(agent.additional_instructions).toBeUndefined();
    expect(agent.relocatedDynamicInstructions).toContain('Lives in Nantes.');
  });

  it("reads the held tail of the paused turn, not an older turn's, on a resume", () => {
    const agent = { ...customAgent(), additional_instructions: '' };
    appendFixedInstructions(agent, 'Memory tool guard.');
    agent.additional_instructions += '\n\n# Existing memory about the user:\n1. Lives in Nantes.';
    const older = {
      content: 'Memory tool guard. (older turn)',
      additional_kwargs: { source: 'dynamic_context' },
    };
    const held = moveDynamicInstructionsToMessages({
      agent: { ...agent },
      messages: history(),
      tokenCounter,
    }).messages;

    releaseDynamicInstructionsHeldInMessages({ agent, messages: [older, ...held] });

    expect(agent.additional_instructions).toBe('Memory tool guard.');
  });
});
