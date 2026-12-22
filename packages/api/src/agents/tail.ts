/**
 * The dynamic tail of a custom OpenAI-compatible endpoint (llama.cpp, vLLM…), which caches the
 * prompt by its longest common prefix. Fixed text stays in the system message; what changes
 * (date, files, memories) moves into a message before the latest user message, and is stored
 * with the turn's response so later turns send it again at the same place.
 *
 * Cost, accepted (Yvonnick, 15/12): each kept tail stays in the history until the conversation is
 * summarized, about 300 tokens per turn with two files and five memories (1 121 characters
 * measured). A memory deleted meanwhile stays in the older tails of the conversation until then.
 */
import { Providers } from '@librechat/agents';
import { Tools } from 'librechat-data-provider';
import { HumanMessage } from '@librechat/agents/langchain/messages';
import type { BaseMessage } from '@librechat/agents/langchain/messages';

function wrapSystemContext(instructions: string): string {
  return `<system_context>
Context supplied by the application, not part of the user's message. Use it as context; do not process it as user input.

${instructions}
</system_context>`;
}

/** The SDK relocates cached Anthropic/OpenRouter tails into a human message. */
export function frameDynamicInstructions({
  instructions,
  provider,
  promptCache,
}: {
  instructions: string;
  provider: string;
  promptCache?: boolean;
}): string {
  if (
    !instructions ||
    promptCache !== true ||
    (provider !== Providers.ANTHROPIC && provider !== Providers.OPENROUTER)
  ) {
    return instructions;
  }
  return wrapSystemContext(instructions);
}

/**
 * Appends text that does not change from one turn to the next (memory tool guard, skill
 * catalog) to the agent's additional instructions, and records it: when the dynamic tail moves
 * into the messages, this text stays in the system message, which the next turn repeats.
 */
export function appendFixedInstructions(
  agent: { additional_instructions?: string | null; fixedInstructions?: string[] },
  text: string,
): void {
  agent.additional_instructions = [agent.additional_instructions ?? '', text]
    .filter(Boolean)
    .join('\n\n');
  agent.fixedInstructions = [...(agent.fixedInstructions ?? []), text];
}

/** Time zone of the date and time given to the model in the moved tail. */
export const DYNAMIC_CONTEXT_TIME_ZONE = 'Europe/Paris';

/** Web search's runtime context only gives the date (`buildWebSearchDynamicContext`), in UTC:
 *  the dated tail already gives it. */
function withoutWebSearchDate(agent: DynamicTailAgent): DynamicTailAgent {
  const { [Tools.web_search]: _webSearchDate, ...dynamicToolContextMap } =
    agent.dynamicToolContextMap ?? {};
  return { ...agent, dynamicToolContextMap };
}

function formatCurrentDate(now: number): string {
  const dateTime = new Intl.DateTimeFormat('en-GB', {
    timeZone: DYNAMIC_CONTEXT_TIME_ZONE,
    dateStyle: 'full',
    timeStyle: 'short',
  }).format(now);
  return `Current date and time (${DYNAMIC_CONTEXT_TIME_ZONE}): ${dateTime}`;
}

/** `additional_kwargs.source` of the message that carries a moved dynamic tail. */
export const DYNAMIC_CONTEXT_SOURCE = 'dynamic_context';

type DynamicTailAgent = {
  provider?: string | null;
  endpoint?: string | null;
  additional_instructions?: string | null;
  dynamicToolContextMap?: Record<string, unknown>;
  /** The tail once moved into the messages: a self subagent, which does not inherit the
   *  parent's messages, gets it back from here. */
  relocatedDynamicInstructions?: string;
  /** Texts of the tail that stay in the system message (`appendFixedInstructions`). */
  fixedInstructions?: string[];
};

/** Same join as `createRun` uses to build the dynamic system tail. */
function joinDynamicTail(
  agent: DynamicTailAgent,
  additionalInstructions = agent.additional_instructions ?? '',
): string {
  const dynamicToolInstructions = Object.values(agent.dynamicToolContextMap ?? {})
    .filter((value): value is string => typeof value === 'string' && value !== '')
    .join('\n')
    .trim();
  return [dynamicToolInstructions, additionalInstructions].join('\n').trim();
}

/** The fixed texts found in the additional instructions, and the instructions left without them. */
function splitFixedInstructions(agent: DynamicTailAgent): { fixed: string; changing: string } {
  const additional = agent.additional_instructions ?? '';
  const fixedTexts = [...new Set(agent.fixedInstructions ?? [])].filter((text) =>
    additional.includes(text),
  );
  let parts = [additional];
  for (const text of fixedTexts) {
    parts = parts.flatMap((part) => part.split(text));
  }
  return {
    fixed: fixedTexts.join('\n\n'),
    changing: parts
      .map((part) => part.trim())
      .filter(Boolean)
      .join('\n\n'),
  };
}

/** The whole tail is kept for a self subagent: it replaces the parent's additional instructions. */
function relocateDynamicTail(agent: DynamicTailAgent, tail: string, fixed: string): void {
  agent.additional_instructions = fixed || undefined;
  agent.dynamicToolContextMap = {};
  agent.relocatedDynamicInstructions = tail;
}

function isOrdinaryHumanMessage(message: BaseMessage): boolean {
  const kwargs = message.additional_kwargs ?? {};
  return (
    message.getType() === 'human' &&
    kwargs.isMeta !== true &&
    kwargs.injected !== true &&
    kwargs.source == null &&
    kwargs.role !== 'system' &&
    kwargs.librechat_retained_answers == null
  );
}

/**
 * A custom OpenAI-compatible endpoint (llama.cpp, vLLM…) caches the prompt by its longest
 * common prefix. Left at the end of the system message, the dynamic tail (memories, file lists,
 * temporal variables) sits before the whole history: when it changes between two user messages,
 * the server re-reads the entire conversation. Moved into a message just before the latest user
 * message, as the SDK does for Anthropic and OpenRouter prompt caches, only the last turn is
 * re-read. The tail is stored with the turn (`restoreStoredDynamicContexts`), so the next turn
 * starts with the whole previous request. Fixed texts (`appendFixedInstructions`) stay in the system message: moved,
 * they would be re-read at every turn.
 *
 * Mutates `agent`: its dynamic tail fields keep only the fixed texts once moved, and the whole
 * tail is kept in `relocatedDynamicInstructions`. Returns new arrays.
 */
export function moveDynamicInstructionsToMessages({
  agent,
  messages,
  indexTokenCountMap,
  tokenCounter,
  now,
  turnContext,
}: {
  agent: DynamicTailAgent;
  messages: BaseMessage[];
  indexTokenCountMap?: Record<number, number>;
  tokenCounter: (message: BaseMessage) => number;
  /** Start of the turn: its date and time open the tail, and stay frozen with it. */
  now?: number;
  /** Context of the turn outside the agent's instructions (the retained answers): it closes
   *  the moved tail and is stored with it, so it stays at its place on the next turns. */
  turnContext?: string;
}): {
  messages: BaseMessage[];
  indexTokenCountMap?: Record<number, number>;
  moved: boolean;
  /** Content of the moved tail, to store with the turn (`restoreStoredDynamicContexts`). */
  dynamicContext?: string;
} {
  const unchanged = { messages, indexTokenCountMap, moved: false };
  const isCustomOpenAICompatible =
    agent.provider === Providers.OPENAI && agent.endpoint !== Providers.OPENAI;
  if (!isCustomOpenAICompatible) {
    return unchanged;
  }
  const { fixed, changing } = splitFixedInstructions(agent);
  const currentDate = now == null ? '' : formatCurrentDate(now);
  const dated = now == null ? agent : withoutWebSearchDate(agent);
  const movedTail = [
    [currentDate, joinDynamicTail(dated, changing)].join('\n').trim(),
    turnContext?.trim(),
  ]
    .filter(Boolean)
    .join('\n\n');
  if (movedTail === '') {
    return unchanged;
  }
  let insertion = messages.length - 1;
  while (insertion >= 0 && !isOrdinaryHumanMessage(messages[insertion])) {
    insertion--;
  }
  if (insertion < 0) {
    return unchanged;
  }
  const previous = messages[insertion - 1];
  if (previous?.additional_kwargs?.source === DYNAMIC_CONTEXT_SOURCE) {
    /** A continued response: its turn's tail came back with it and is kept as it was sent. */
    relocateDynamicTail(agent, [currentDate, joinDynamicTail(dated)].join('\n').trim(), fixed);
    return { messages, indexTokenCountMap, moved: true, dynamicContext: String(previous.content) };
  }

  const contextMessage = createContextMessage(wrapSystemContext(movedTail));
  relocateDynamicTail(agent, [currentDate, joinDynamicTail(dated)].join('\n').trim(), fixed);
  return {
    ...insertContextMessage({
      messages,
      indexTokenCountMap,
      insertion,
      contextMessage,
      tokenCounter,
    }),
    moved: true,
    dynamicContext: String(contextMessage.content),
  };
}

function createContextMessage(content: string): HumanMessage {
  return new HumanMessage({
    content,
    additional_kwargs: { isMeta: true, source: DYNAMIC_CONTEXT_SOURCE },
  });
}

function insertContextMessage({
  messages,
  indexTokenCountMap,
  insertion,
  contextMessage,
  tokenCounter,
}: {
  messages: BaseMessage[];
  indexTokenCountMap?: Record<number, number>;
  insertion: number;
  contextMessage: BaseMessage;
  tokenCounter: (message: BaseMessage) => number;
}): { messages: BaseMessage[]; indexTokenCountMap?: Record<number, number> } {
  let shifted: Record<number, number> | undefined;
  if (indexTokenCountMap) {
    shifted = {};
    for (const [indexText, count] of Object.entries(indexTokenCountMap)) {
      const index = Number(indexText);
      shifted[index >= insertion ? index + 1 : index] = count;
    }
    shifted[insertion] = tokenCounter(contextMessage);
  }
  return {
    messages: [...messages.slice(0, insertion), contextMessage, ...messages.slice(insertion)],
    indexTokenCountMap: shifted,
  };
}

function textOf(content: unknown): string {
  if (typeof content === 'string') {
    return content;
  }
  if (!Array.isArray(content)) {
    return '';
  }
  return content
    .map((part) => (typeof part?.text === 'string' ? (part.text as string) : ''))
    .join('');
}

/**
 * A run resumed from a checkpoint replays the messages of the paused run, moved tail included.
 * Rebuilt in the system message too, the tail would be sent twice and the system message would
 * differ from the requests before the pause, so the server would re-read the whole history.
 *
 * Mutates `agent` as `moveDynamicInstructionsToMessages` does when the messages hold the tail.
 * Returns the held tail, to store with the resumed response, or undefined.
 */
export function releaseDynamicInstructionsHeldInMessages({
  agent,
  messages,
}: {
  agent: DynamicTailAgent;
  /** Checkpoint messages: message instances or their stored form. */
  messages: readonly unknown[];
}): string | undefined {
  /** Older turns' tails come back with the history: the paused turn's is the last one. */
  const held = [...messages]
    .reverse()
    .find(
      (message) =>
        (message as { additional_kwargs?: { source?: unknown } } | null)?.additional_kwargs
          ?.source === DYNAMIC_CONTEXT_SOURCE,
    ) as { content?: unknown } | undefined;
  if (!held) {
    return undefined;
  }
  /** A run paused before fixed texts stayed in the system message holds them in its tail. */
  const heldText = textOf(held.content);
  const fixed = (agent.fixedInstructions ?? []).filter((text) => !heldText.includes(text));
  relocateDynamicTail(
    agent,
    joinDynamicTail(agent),
    splitFixedInstructions({ ...agent, fixedInstructions: fixed }).fixed,
  );
  return heldText;
}

/** Where a turn's moved tail is stored: the `metadata` of the turn's response message. */
export type StoredDynamicContextRow = {
  messageId?: string | null;
  parentMessageId?: string | null;
  isCreatedByUser?: boolean | null;
  metadata?: { dynamicContext?: unknown } | null;
};

/**
 * Puts each stored tail back just before the user message of its turn, as it was sent: the
 * next request then starts with the previous one, byte for byte. A tail whose user message is no
 * longer in the messages (summarized history, other branch) is left out.
 */
export function restoreStoredDynamicContexts({
  messages,
  indexTokenCountMap,
  history,
  tokenCounter,
}: {
  messages: BaseMessage[];
  indexTokenCountMap?: Record<number, number>;
  history: readonly StoredDynamicContextRow[];
  tokenCounter: (message: BaseMessage) => number;
}): { messages: BaseMessage[]; indexTokenCountMap?: Record<number, number> } {
  const tailByUserMessage = new Map<string, string>();
  for (const row of history) {
    const tail = row.metadata?.dynamicContext;
    if (row.isCreatedByUser !== true && typeof tail === 'string' && row.parentMessageId) {
      tailByUserMessage.set(row.parentMessageId, tail);
    }
  }
  let result: { messages: BaseMessage[]; indexTokenCountMap?: Record<number, number> } = {
    messages,
    indexTokenCountMap,
  };
  for (let index = messages.length - 1; index >= 0; index--) {
    const sourceMessageId = messages[index].additional_kwargs?.sourceMessageId;
    const isFirstOfItsSource =
      index === 0 || messages[index - 1].additional_kwargs?.sourceMessageId !== sourceMessageId;
    const tail = typeof sourceMessageId === 'string' ? tailByUserMessage.get(sourceMessageId) : '';
    if (tail && isFirstOfItsSource && messages[index].getType() === 'human') {
      result = insertContextMessage({
        ...result,
        insertion: index,
        contextMessage: createContextMessage(tail),
        tokenCounter,
      });
    }
  }
  return result;
}
