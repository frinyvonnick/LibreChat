import { Providers } from '@librechat/agents';
import { AIMessage, HumanMessage } from '@librechat/agents/langchain/messages';
import type { BaseMessage } from '@librechat/agents/langchain/messages';
import {
  moveDynamicInstructionsToMessages,
  releaseDynamicInstructionsHeldInMessages,
} from './tail';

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

    expect(releaseDynamicInstructionsHeldInMessages({ agent, messages: moved })).toBe(true);

    expect(agent.additional_instructions).toBeUndefined();
    expect(agent.dynamicToolContextMap).toEqual({});
    expect(agent.relocatedDynamicInstructions).toContain('Lives in Nantes.');
  });

  it('keeps the tail when the checkpoint messages do not hold it', () => {
    const agent = customAgent();

    expect(releaseDynamicInstructionsHeldInMessages({ agent, messages: history() })).toBe(false);

    expect(agent.additional_instructions).toBe(customAgent().additional_instructions);
    expect(agent.dynamicToolContextMap).toEqual(customAgent().dynamicToolContextMap);
  });
});
