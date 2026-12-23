import { AIMessage, HumanMessage } from '@librechat/agents/langchain/messages';
import { buildMemoryInput, MEMORY_INPUT_HEADER, MEMORY_INPUT_OMITTED } from './memoryInput';

/** One token per four characters: enough to make the budget bite in a test. */
const countTokens = async (text: string) => Math.ceil(text.length / 4);

describe('buildMemoryInput (fork snotra): the window of the memory agent', () => {
  it('passes a chat that fits as it is, under its header', async () => {
    const messages = [new HumanMessage('I live in Nantes.'), new AIMessage('Noted.')];
    const built = await buildMemoryInput({ messages, maxInputTokens: 1_000, countTokens });

    expect(built.text).toBe(`${MEMORY_INPUT_HEADER}Human: I live in Nantes.\nAI: Noted.`);
    expect(built.truncated).toBe(false);
  });

  it('drops whole messages from the start, never half of one, and says it did', async () => {
    const messages = [
      new HumanMessage('first '.repeat(40)),
      new AIMessage('second '.repeat(40)),
      new HumanMessage('My daughter is called Claire.'),
      new AIMessage('A lovely name.'),
    ];
    const built = await buildMemoryInput({ messages, maxInputTokens: 60, countTokens });

    expect(built.truncated).toBe(true);
    expect(built.text).toBe(
      `${MEMORY_INPUT_HEADER}${MEMORY_INPUT_OMITTED}Human: My daughter is called Claire.\nAI: A lovely name.`,
    );
    expect(await countTokens(built.text)).toBeLessThanOrEqual(60);
  });

  it('keeps the author and the end of a last message too long on its own', async () => {
    const messages = [
      new AIMessage('Earlier answer.'),
      new HumanMessage(`${'filler '.repeat(200)}and I am allergic to peanuts.`),
    ];
    const built = await buildMemoryInput({ messages, maxInputTokens: 50, countTokens });

    expect(built.truncated).toBe(true);
    expect(built.text.startsWith(`${MEMORY_INPUT_HEADER}${MEMORY_INPUT_OMITTED}Human: […]`)).toBe(
      true,
    );
    expect(built.text.endsWith('and I am allergic to peanuts.')).toBe(true);
    expect(built.text).not.toContain('Earlier answer.');
    expect(await countTokens(built.text)).toBeLessThanOrEqual(50);
  });

  it('also holds the character cap, whatever the token count says', async () => {
    const messages = [new HumanMessage('a'.repeat(100)), new AIMessage('short')];
    const built = await buildMemoryInput({
      messages,
      maxInputTokens: 1_000,
      maxInputChars: 40,
      countTokens,
    });

    expect(built.text).toBe(`${MEMORY_INPUT_HEADER}${MEMORY_INPUT_OMITTED}AI: short`);
  });

  it('drops the header and the marker before the chat when the budget cannot hold them', async () => {
    const messages = [
      new HumanMessage(`OLDER ${'a'.repeat(600)}`),
      new HumanMessage('Remember LATEST'),
    ];
    const built = await buildMemoryInput({ messages, maxInputTokens: 6, countTokens });

    expect(built.text).toBe('Human: Remember LATEST');
  });
});
