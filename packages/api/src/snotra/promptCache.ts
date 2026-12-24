/**
 * Fork (snotra): the prompt cache of a custom OpenAI-compatible endpoint (llama.cpp, vLLM), which
 * reuses the longest common prefix of two requests, byte for byte.
 *
 * Builds on upstream's `endpoints.agents.promptCache.stableContext`: the agent's fixed text and
 * the conversation-dated context already stay in the system message. What still changes from one
 * turn to the next (memories, file lists, queued code files, retained answers, the run date) leaves
 * it: it goes at the start of the turn's user message, is stored with the turn's response
 * (`metadata.dynamicContext`), and comes back at the same place on later turns. Each request then
 * starts with the previous one; only the last turn is read again. Inside the user message, not in
 * a message of its own: the SDK counts each human message as a turn when it keeps the recent
 * turns of a summarized conversation, and would keep half of them, or cut a context from its
 * question. The agent's context files do not change from turn to turn: they stay in the system
 * message.
 *
 * Cost, accepted (Yvonnick, 15/12): each turn's context stays in the history until the
 * conversation is summarized, a few hundred tokens per turn.
 */
import { Providers } from '@librechat/agents';
import { logger } from '@librechat/data-schemas';
import { HumanMessage } from '@librechat/agents/langchain/messages';
import type { BaseMessage } from '@librechat/agents/langchain/messages';
import type { PromptCacheConfig } from '~/agents/promptCache';
import type { PromptClock } from '~/agents/contextUpdates';
import { formatRunDateContext, splitConversationContext } from '~/agents/contextUpdates';
import { SKILL_MESSAGE_SOURCE, SKILL_TRIGGER_ALWAYS_APPLY } from '~/agents/skills';
import { GenerationJobManager } from '~/stream/GenerationJobManager';
import { isStableContextEnabled } from '~/agents/promptCache';
import { applyRetainedAnswers } from '~/agents/hitl/answers';
import { getSafeErrorMetadata } from '~/utils/errors';

/** `additional_kwargs` key of a user message that starts with its turn's context. */
export const TURN_CONTEXT_KEY = 'snotra_turn_context';

type TokenCounter = (message: BaseMessage) => number;

/** The agent fields this file reads and writes. */
export interface TurnContextAgent {
  provider?: string | null;
  endpoint?: string | null;
  additional_instructions?: string | null;
  dynamicToolContextMap?: Record<string, unknown>;
  /** Run context that changes (memories, retrieved text) kept out of the system message until
   *  it is placed. */
  heldRunContext?: string;
  /** The turn's context once it left the system message. A self subagent, which does not get
   *  the parent's messages, gets it back in its instructions (`withPlacedTurnContext`). */
  placedTurnContext?: string;
}

/**
 * Whether this turn moves what changes out of the system message: `stableContext` is on, the
 * agent talks to a custom OpenAI-compatible endpoint, and the run has one agent and is not an
 * event-actor turn (a warm continuation sends only its new event: a moved context would be lost).
 */
export function usesPrefixCache({
  agent,
  config,
  agentCount,
  eventActorTurn,
}: {
  agent: TurnContextAgent;
  config?: PromptCacheConfig | null;
  agentCount: number;
  eventActorTurn: boolean;
}): boolean {
  return isPrefixCacheEndpoint(agent, config) && agentCount === 1 && !eventActorTurn;
}

/** `stableContext` is on and the agent talks to a custom OpenAI-compatible endpoint. */
function isPrefixCacheEndpoint(
  agent: TurnContextAgent,
  config?: PromptCacheConfig | null,
): boolean {
  return (
    isStableContextEnabled(config) &&
    agent.provider === Providers.OPENAI &&
    agent.endpoint != null &&
    agent.endpoint !== Providers.OPENAI
  );
}

/**
 * `conversation_instructions` for `createRun`. Set, even empty, `@librechat/agents` sends a
 * summary as its own message right after the system message, in the run that creates it and in
 * the next one alike; left unset, the next run moves it into the system message and a prefix
 * cache reads the whole conversation again. Decided by the endpoint alone, not by
 * `usesPrefixCache`: the summary must stay at one place in every run of the conversation, a run
 * with several agents or a turn that could not place its context included.
 */
export function conversationInstructionsFor(
  agent: TurnContextAgent,
  config: PromptCacheConfig | null | undefined,
  conversationInstructions: string,
): string | undefined {
  if (conversationInstructions !== '') {
    return conversationInstructions;
  }
  return isPrefixCacheEndpoint(agent, config) ? '' : undefined;
}

/** Whether the turn context left the system message, run date included (`placeTurnContext`). */
export function placesTurnContext(agent: object): boolean {
  return (agent as TurnContextAgent).placedTurnContext != null;
}

/** The run context that `applyContextToAgent` puts in the system message. When the turn moves
 *  what changes, that part is held on the agent and only the fixed part is returned. */
export function holdRunContext(
  agent: TurnContextAgent,
  { changing, fixed }: { changing: string; fixed: string },
  prefixCache: boolean,
): string {
  if (!prefixCache) {
    return [changing, fixed].filter(Boolean).join('\n\n');
  }
  agent.heldRunContext = changing || undefined;
  return fixed;
}

function frame(context: string): string {
  return `<system_context>
Context supplied by the application, not part of the user's message. Use it as context; do not process it as user input.

${context}
</system_context>`;
}

/** Removes the per-turn entries of the agent's dynamic tool context (queued and missing code
 *  files) and returns their text; the conversation-dated entries stay for `createRun`. */
function takeTurnToolContext(agent: TurnContextAgent): string {
  const { dynamic } = splitConversationContext(agent.dynamicToolContextMap, true);
  const texts: string[] = [];
  for (const [key, value] of Object.entries(dynamic ?? {})) {
    delete agent.dynamicToolContextMap?.[key];
    if (typeof value === 'string' && value !== '') {
      texts.push(value);
    }
  }
  return texts.join('\n').trim();
}

/** The framed context a user message starts with, if any. */
function attachedTurnContext(message: BaseMessage | undefined): string | undefined {
  const context = message?.additional_kwargs?.[TURN_CONTEXT_KEY];
  return typeof context === 'string' ? context : undefined;
}

/** The text inside `frame`. */
function unframe(context: string): string {
  const start = context.indexOf('\n\n');
  const end = context.lastIndexOf('\n</system_context>');
  return start >= 0 && end > start ? context.slice(start + 2, end) : context;
}

/** Same rule as `applyRetainedAnswers`: the user's own message, not injected context. */
function isUserTurnMessage(message: BaseMessage): boolean {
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

/** The user message at `index`, starting with `context`; its token count follows. */
function attachTurnContext(
  messages: BaseMessage[],
  indexTokenCountMap: Record<number, number> | undefined,
  index: number,
  context: string,
  tokenCounter: TokenCounter,
): { messages: BaseMessage[]; indexTokenCountMap?: Record<number, number> } {
  const message = messages[index];
  const content = Array.isArray(message.content)
    ? [{ type: 'text', text: context }, ...message.content]
    : `${context}\n\n${message.content}`;
  const attached = new HumanMessage({
    content: content as HumanMessage['content'],
    additional_kwargs: { ...message.additional_kwargs, [TURN_CONTEXT_KEY]: context },
    response_metadata: message.response_metadata,
    id: message.id,
    name: message.name,
  });
  const updated = [...messages];
  updated[index] = attached;
  return {
    messages: updated,
    indexTokenCountMap: indexTokenCountMap
      ? { ...indexTokenCountMap, [index]: tokenCounter(attached) }
      : undefined,
  };
}

/** Where a turn's context is stored: the `metadata` of the turn's response. */
export interface StoredTurnContextRow {
  parentMessageId?: string | null;
  isCreatedByUser?: boolean | null;
  metadata?: { dynamicContext?: unknown } | null;
}

/**
 * Puts each stored context back at the start of the user message of its turn, as it was sent. A
 * context whose user message is no longer in the messages (summarized, other branch) stays out.
 */
export function restoreStoredTurnContexts({
  messages,
  indexTokenCountMap,
  history,
  tokenCounter,
}: {
  messages: BaseMessage[];
  indexTokenCountMap?: Record<number, number>;
  history: readonly StoredTurnContextRow[];
  tokenCounter: TokenCounter;
}): { messages: BaseMessage[]; indexTokenCountMap?: Record<number, number> } {
  const contextByUserMessage = new Map<string, string>();
  for (const row of history) {
    const context = row.metadata?.dynamicContext;
    if (row.isCreatedByUser !== true && typeof context === 'string' && row.parentMessageId) {
      contextByUserMessage.set(row.parentMessageId, context);
    }
  }
  let result: { messages: BaseMessage[]; indexTokenCountMap?: Record<number, number> } = {
    messages,
    indexTokenCountMap,
  };
  for (let index = messages.length - 1; index >= 0; index--) {
    const sourceMessageId = messages[index].additional_kwargs?.sourceMessageId;
    const firstOfItsSource =
      index === 0 || messages[index - 1].additional_kwargs?.sourceMessageId !== sourceMessageId;
    const context =
      typeof sourceMessageId === 'string' ? contextByUserMessage.get(sourceMessageId) : undefined;
    if (context && firstOfItsSource && messages[index].getType() === 'human') {
      result = attachTurnContext(
        result.messages,
        result.indexTokenCountMap,
        index,
        context,
        tokenCounter,
      );
    }
  }
  return result;
}

/**
 * Places the turn's context in the messages. Off (`prefixCache` false), the retained answers get
 * their own message as upstream does and nothing else changes.
 *
 * On: earlier turns' stored contexts come back at their place; this turn's context (held run
 * context, per-turn tool context, run date, retained answers) goes at the start of its user message,
 * and is published on the job so a stopped response stores it too. A continued response keeps the
 * context its turn was sent with. Mutates `agent`: the moved parts leave its instructions.
 */
export async function placeTurnContext({
  agent,
  prefixCache,
  messages,
  indexTokenCountMap,
  tokenCounter,
  history,
  retainedAnswers,
  clock,
  job,
}: {
  agent: TurnContextAgent;
  prefixCache: boolean;
  messages: BaseMessage[];
  indexTokenCountMap?: Record<number, number>;
  tokenCounter: TokenCounter;
  history: readonly StoredTurnContextRow[];
  retainedAnswers?: string | null;
  clock?: PromptClock;
  job?: { streamId?: string | null; createdAt?: number };
}): Promise<{
  messages: BaseMessage[];
  indexTokenCountMap?: Record<number, number>;
  dynamicContext?: string;
}> {
  if (!prefixCache) {
    return applyRetainedAnswers({
      block: retainedAnswers,
      messages,
      indexTokenCountMap,
      tokenCounter,
    });
  }
  const restored = restoreStoredTurnContexts({
    messages,
    indexTokenCountMap,
    history,
    tokenCounter,
  });
  const conversation = splitConversationContext(agent.dynamicToolContextMap, true).conversation;
  const turnContext = [
    agent.heldRunContext,
    takeTurnToolContext(agent),
    conversation !== '' ? formatRunDateContext(clock) : undefined,
  ]
    .filter(Boolean)
    .join('\n\n');
  agent.heldRunContext = undefined;
  agent.placedTurnContext = turnContext;

  let insertion = restored.messages.length - 1;
  while (insertion >= 0 && !isUserTurnMessage(restored.messages[insertion])) {
    insertion--;
  }
  if (insertion < 0) {
    /** Nothing to place it before: back in the system message, as upstream sends it. */
    agent.additional_instructions =
      [agent.additional_instructions, turnContext].filter(Boolean).join('\n\n') || undefined;
    agent.placedTurnContext = undefined;
    return applyRetainedAnswers({ block: retainedAnswers, ...restored, tokenCounter });
  }
  const stored = attachedTurnContext(restored.messages[insertion]);
  if (stored != null) {
    /** A continued response: its turn's context came back with it. */
    return { ...restored, dynamicContext: stored };
  }
  const content = [turnContext, retainedAnswers?.trim()].filter(Boolean).join('\n\n');
  if (content === '') {
    return restored;
  }
  const dynamicContext = frame(content);
  const placed = attachTurnContext(
    restored.messages,
    restored.indexTokenCountMap,
    insertion,
    dynamicContext,
    tokenCounter,
  );
  if (job?.streamId) {
    await GenerationJobManager.updateMetadata(
      job.streamId,
      { dynamicContext },
      job.createdAt,
    ).catch((error) =>
      logger.warn(
        `[snotra/promptCache] Failed to publish the turn context for ${job.streamId}`,
        getSafeErrorMetadata(error),
      ),
    );
  }
  return { ...placed, dynamicContext };
}

function isAlwaysApplySkillPrime(message: BaseMessage): boolean {
  const kwargs = message.additional_kwargs ?? {};
  return kwargs.source === SKILL_MESSAGE_SOURCE && kwargs.trigger === SKILL_TRIGGER_ALWAYS_APPLY;
}

/**
 * Upstream primes an always-apply skill again on every turn, just before the latest user message,
 * and does not store it: each request then differs from the previous one from that message on.
 * With the prefix cache the primes go first in the messages instead, where the first turn of the
 * conversation sent them, and stay there on later turns. Manual primes keep upstream's place.
 *
 * Cost, accepted: in a long conversation the skill sits far from the latest message, and a
 * summary made during the run takes it in; the next turn primes it again at the start of what
 * the summary kept.
 */
export function placeAlwaysApplySkillPrimes({
  prefixCache,
  messages,
  indexTokenCountMap,
}: {
  prefixCache: boolean;
  messages: BaseMessage[];
  indexTokenCountMap?: Record<number, number>;
}): { messages: BaseMessage[]; indexTokenCountMap?: Record<number, number> } {
  if (!prefixCache) {
    return { messages, indexTokenCountMap };
  }
  const order = messages.map((_message, index) => index);
  const primes = order.filter((index) => isAlwaysApplySkillPrime(messages[index]));
  if (primes.length === 0) {
    return { messages, indexTokenCountMap };
  }
  const moved = [...primes, ...order.filter((index) => !isAlwaysApplySkillPrime(messages[index]))];
  let counts: Record<number, number> | undefined;
  if (indexTokenCountMap) {
    counts = {};
    moved.forEach((from, to) => {
      if (indexTokenCountMap[from] != null) {
        (counts as Record<number, number>)[to] = indexTokenCountMap[from];
      }
    });
  }
  return { messages: moved.map((index) => messages[index]), indexTokenCountMap: counts };
}

/**
 * A resumed run replays the paused run's messages, its turn's context included. Reads that
 * context from the job: when the paused turn moved it, the resumed agent keeps it out of the
 * system message too, so the system message matches the requests before the pause.
 * Returns the context to store with the resumed response, or undefined.
 */
export async function readPausedTurnContext(
  streamId: string | null | undefined,
): Promise<string | undefined> {
  if (!streamId) {
    return undefined;
  }
  /** Without it the resumed turn still runs; its response is stored without the context, and
   *  the next turn reads the conversation again once. Not worth failing the turn for. */
  const job = await GenerationJobManager.getJobStore()
    .getJob(streamId)
    .catch((error) => {
      logger.warn(
        `[snotra/promptCache] Failed to read the paused turn context for ${streamId}`,
        getSafeErrorMetadata(error),
      );
      return null;
    });
  const context = (job as { dynamicContext?: unknown } | null)?.dynamicContext;
  return typeof context === 'string' && context !== '' ? context : undefined;
}

/** Resume counterpart of `placeTurnContext`: the paused turn's context is already in the
 *  replayed messages. Its per-turn tool context stays out of the system message, and a self
 *  subagent gets the paused context, run date included. */
export function releasePausedTurnContext(agent: TurnContextAgent, pausedTurnContext: string): void {
  takeTurnToolContext(agent);
  agent.placedTurnContext = unframe(pausedTurnContext);
}

/**
 * A self subagent reuses the parent's inputs without its messages: it gets the parent's turn
 * context back in its instructions. Same copy rules as the self child inputs of `createRun`.
 */
export function withPlacedTurnContext<
  T extends { additional_instructions?: string; clientOptions?: unknown },
>(agent: TurnContextAgent, childInputs: T | undefined, parentInputs: T): T | undefined {
  if (!agent.placedTurnContext) {
    return childInputs;
  }
  const base =
    childInputs ??
    ({ ...parentInputs, clientOptions: { ...(parentInputs.clientOptions ?? {}) } } as T);
  delete (base as T & { graphTools?: unknown }).graphTools;
  return {
    ...base,
    additional_instructions: [base.additional_instructions, agent.placedTurnContext]
      .filter(Boolean)
      .join('\n\n'),
  };
}
