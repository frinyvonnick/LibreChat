import { Providers } from '@librechat/agents';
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

type DynamicTailAgent = {
  provider?: string | null;
  endpoint?: string | null;
  additional_instructions?: string | null;
  dynamicToolContextMap?: Record<string, unknown>;
};

/** Same join as `createRun` uses to build the dynamic system tail. */
function joinDynamicTail(agent: DynamicTailAgent): string {
  const dynamicToolInstructions = Object.values(agent.dynamicToolContextMap ?? {})
    .filter((value): value is string => typeof value === 'string' && value !== '')
    .join('\n')
    .trim();
  return [dynamicToolInstructions, agent.additional_instructions ?? ''].join('\n').trim();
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
 * re-read.
 *
 * Mutates `agent`: its dynamic tail fields are emptied once moved. Returns new arrays.
 */
export function moveDynamicInstructionsToMessages({
  agent,
  messages,
  indexTokenCountMap,
  tokenCounter,
}: {
  agent: DynamicTailAgent;
  messages: BaseMessage[];
  indexTokenCountMap?: Record<number, number>;
  tokenCounter: (message: BaseMessage) => number;
}): { messages: BaseMessage[]; indexTokenCountMap?: Record<number, number>; moved: boolean } {
  const unchanged = { messages, indexTokenCountMap, moved: false };
  const isCustomOpenAICompatible =
    agent.provider === Providers.OPENAI && agent.endpoint !== Providers.OPENAI;
  if (!isCustomOpenAICompatible) {
    return unchanged;
  }
  const tail = joinDynamicTail(agent);
  if (tail === '') {
    return unchanged;
  }
  let insertion = messages.length - 1;
  while (insertion >= 0 && !isOrdinaryHumanMessage(messages[insertion])) {
    insertion--;
  }
  if (insertion < 0) {
    return unchanged;
  }

  const contextMessage = new HumanMessage({
    content: wrapSystemContext(tail),
    additional_kwargs: { isMeta: true, source: 'dynamic_context' },
  });
  let shifted: Record<number, number> | undefined;
  if (indexTokenCountMap) {
    shifted = {};
    for (const [indexText, count] of Object.entries(indexTokenCountMap)) {
      const index = Number(indexText);
      shifted[index >= insertion ? index + 1 : index] = count;
    }
    shifted[insertion] = tokenCounter(contextMessage);
  }
  agent.additional_instructions = undefined;
  agent.dynamicToolContextMap = {};
  return {
    messages: [...messages.slice(0, insertion), contextMessage, ...messages.slice(insertion)],
    indexTokenCountMap: shifted,
    moved: true,
  };
}
