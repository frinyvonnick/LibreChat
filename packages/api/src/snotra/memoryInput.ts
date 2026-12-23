import { getBufferString } from '@librechat/agents/langchain/messages';
import type { BaseMessage } from '@librechat/agents/langchain/messages';

/**
 * Fork (snotra): the window the memory agent reads, cut by whole messages.
 *
 * Upstream cuts the chat at a character count, then at a token count from the end: the first
 * message kept loses its start, often its author line, and the agent reads half a sentence
 * without knowing who said it. Here a message is kept whole or dropped; only the last one, when
 * it is too long on its own, keeps its author and its end. The header and the omission marker
 * are upstream's.
 */
export const MEMORY_INPUT_HEADER = '# Current Chat:\n\n';
export const MEMORY_INPUT_OMITTED = '[Earlier chat content omitted due to memory input limit]\n\n';
/** Stands for the start of a last message cut to fit. */
const CUT_START = '[…] ';

export interface MemoryInputOptions {
  messages: BaseMessage[];
  /** Tokens of the whole input at most, header and marker included. */
  maxInputTokens: number;
  /** Characters of the kept chat at most, header and marker excluded (upstream's cap). */
  maxInputChars?: number;
  countTokens: (text: string) => number | Promise<number>;
}

export interface MemoryInput {
  text: string;
  tokenCount: number;
  truncated: boolean;
  /** Characters of the whole chat before any cut. */
  originalLength: number;
}

export async function buildMemoryInput({
  messages,
  maxInputTokens,
  maxInputChars = Number.POSITIVE_INFINITY,
  countTokens,
}: MemoryInputOptions): Promise<MemoryInput> {
  const lines = messages.map((message) => getBufferString([message]));
  const whole = lines.join('\n');
  const fits = async (body: string, omitted: boolean, framed = true) =>
    body.length <= maxInputChars &&
    (await countTokens(compose(body, omitted, framed))) <= maxInputTokens;

  if (await fits(whole, false)) {
    const text = compose(whole, false);
    return {
      text,
      tokenCount: await countTokens(text),
      truncated: false,
      originalLength: whole.length,
    };
  }

  let kept = '';
  let start = lines.length;
  while (start > 0) {
    const candidate = start === lines.length ? lines[start - 1] : `${lines[start - 1]}\n${kept}`;
    if (!(await fits(candidate, true))) {
      break;
    }
    kept = candidate;
    start -= 1;
  }
  let framed = true;
  if (start === lines.length && lines.length > 0) {
    const last = lines[lines.length - 1];
    kept = await cutLastMessage(last, (body) => fits(body, true));
    if (kept === '') {
      // A budget too small for the header and the marker: the chat comes first.
      framed = false;
      kept = (await fits(last, true, false))
        ? last
        : await cutLastMessage(last, (body) => fits(body, true, false));
    }
  }
  const text = compose(kept, true, framed);
  return {
    text,
    tokenCount: await countTokens(text),
    truncated: true,
    originalLength: whole.length,
  };
}

/** The header, the marker when something was dropped, then the chat; `framed: false` drops
 *  both, for a budget too small to hold them. */
function compose(body: string, omitted: boolean, framed = true): string {
  return framed ? `${MEMORY_INPUT_HEADER}${omitted ? MEMORY_INPUT_OMITTED : ''}${body}` : body;
}

/** The last message, its author kept and the longest end that fits (binary search). */
async function cutLastMessage(
  line: string,
  fits: (body: string) => Promise<boolean>,
): Promise<string> {
  const separator = line.indexOf(': ');
  const author = separator >= 0 ? line.slice(0, separator + 2) : '';
  const content = line.slice(author.length);
  const shaped = (length: number) =>
    `${author}${CUT_START}${content.slice(content.length - length)}`;
  let low = 0;
  let high = content.length;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (await fits(shaped(middle))) {
      low = middle;
    } else {
      high = middle - 1;
    }
  }
  return low > 0 ? shaped(low) : '';
}
