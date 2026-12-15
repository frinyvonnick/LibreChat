import { ChatGenerationChunk } from '@langchain/core/outputs';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { AIMessageChunk, HumanMessage } from '@librechat/agents/langchain/messages';
import {
  Run,
  Providers,
  GraphEvents,
  formatAgentMessages,
  createContentAggregator,
} from '@librechat/agents';
import type { CallbackManagerForLLMRun } from '@langchain/core/callbacks/manager';
import type { BaseMessage } from '@librechat/agents/langchain/messages';
import type { ChatResult } from '@langchain/core/outputs';
import type * as t from '@librechat/agents';
import type { StoredDynamicContextRow } from './tail';
import {
  DYNAMIC_CONTEXT_SOURCE,
  appendFixedInstructions,
  restoreStoredDynamicContexts,
  moveDynamicInstructionsToMessages,
} from './tail';
import { formatMemoryContext, memoryInstructions, memoryToolUsageGuard } from './memory';
import { buildAgentAdditionalInstructions } from './context';

/**
 * A prompt-caching server (llama.cpp, vLLM) reuses the longest common prefix of two requests.
 * The history rebuilt from storage at the next turn must therefore repeat, byte for byte, what
 * the model was sent during the previous turn: one assistant message per tool step, the text the
 * model wrote between two calls, and each tool result with the same text as live. This test drives
 * two turns through the SDK the way LibreChat drives a custom endpoint (legacy string content,
 * event-driven tools, `createContentAggregator` for storage, `formatAgentMessages` to restore),
 * and compares what the model receives. The system prompt is left out: an overriding model
 * receives the messages without it. Reasoning between two calls is not covered.
 */

type ScriptedStep = {
  toolCall?: { id: string; name: string; args: Record<string, unknown> };
  text?: string;
};

/** What a chat-completions request carries for each message, in a stable serialization. */
function toWire(message: BaseMessage): string {
  const type = message.getType();
  const roles: Record<string, string> = { human: 'user', ai: 'assistant' };
  const role = roles[type] ?? type;
  const wire: Record<string, unknown> = { role, content: message.content };
  if (type === 'ai') {
    const toolCalls = (message as AIMessageChunk).tool_calls ?? [];
    if (toolCalls.length > 0) {
      wire.tool_calls = toolCalls.map((call) => ({
        id: call.id,
        name: call.name,
        arguments: JSON.stringify(call.args),
      }));
    }
  }
  if (type === 'tool') {
    wire.tool_call_id = (message as unknown as { tool_call_id: string }).tool_call_id;
  }
  return JSON.stringify(wire);
}

/** Streams its steps in order, as a chat-completions model does, and records every request. */
class ScriptedModel extends BaseChatModel {
  readonly requests: string[][] = [];
  private next = 0;

  constructor(private readonly steps: ScriptedStep[]) {
    super({});
  }

  _llmType(): string {
    return 'scripted';
  }

  async *_streamResponseChunks(
    messages: BaseMessage[],
    _options: this['ParsedCallOptions'],
    runManager?: CallbackManagerForLLMRun,
  ): AsyncGenerator<ChatGenerationChunk> {
    this.requests.push(messages.map(toWire));
    const step = this.steps[this.next++];
    if (step.text) {
      yield new ChatGenerationChunk({
        text: step.text,
        message: new AIMessageChunk({ content: step.text }),
      });
      await runManager?.handleLLMNewToken(step.text);
    }
    if (step.toolCall) {
      yield new ChatGenerationChunk({
        text: '',
        message: new AIMessageChunk({
          content: '',
          tool_call_chunks: [
            {
              id: step.toolCall.id,
              name: step.toolCall.name,
              args: JSON.stringify(step.toolCall.args),
              index: 0,
              type: 'tool_call_chunk',
            },
          ],
        }),
      });
      await runManager?.handleLLMNewToken('');
    }
  }

  async _generate(): Promise<ChatResult> {
    throw new Error('The graph streams this model.');
  }
}

const toolResults: Record<string, string> = {
  call_alpha: 'alpha result',
  call_beta: 'beta result',
  call_gamma: 'gamma result',
};

async function playTurn(
  messages: BaseMessage[],
  steps: ScriptedStep[],
  additionalInstructions?: string,
): Promise<{ requests: string[][]; storedContent: unknown[]; system: string[] }> {
  const { contentParts, aggregateContent } = createContentAggregator();
  const aggregate = {
    handle: (event: string, data: unknown) =>
      aggregateContent({ event: event as GraphEvents, data: data as t.RunStep }),
  };
  const model = new ScriptedModel(steps);
  const run = await Run.create<t.IState>({
    runId: `turn-${messages.length}`,
    graphConfig: {
      type: 'standard',
      agents: [
        {
          agentId: 'agent',
          provider: Providers.OPENAI,
          endpoint: 'Qwen4-35B-A3B',
          clientOptions: { model: 'Qwen4-35B-A3B', streaming: true, streamUsage: false },
          instructions: 'You answer with the lookup tool.',
          additional_instructions: additionalInstructions,
          useLegacyContent: true,
          toolDefinitions: [
            {
              name: 'lookup',
              description: 'Looks a word up.',
              parameters: { type: 'object', properties: { word: { type: 'string' } } },
            },
          ],
        },
      ],
    },
    toolOutputReferences: { enabled: true },
    returnContent: true,
    skipCleanup: true,
    customHandlers: {
      [GraphEvents.ON_RUN_STEP]: aggregate,
      [GraphEvents.ON_RUN_STEP_DELTA]: aggregate,
      [GraphEvents.ON_RUN_STEP_COMPLETED]: aggregate,
      [GraphEvents.ON_MESSAGE_DELTA]: aggregate,
      [GraphEvents.ON_REASONING_DELTA]: aggregate,
      [GraphEvents.ON_TOOL_EXECUTE]: {
        handle: (_event: string, data: unknown) => {
          const request = data as t.ToolExecuteBatchRequest;
          request.resolve(
            request.toolCalls.map((call) => ({
              toolCallId: call.id,
              content: toolResults[call.id],
              status: 'success' as const,
            })),
          );
        },
      },
    },
  });
  run.Graph!.overrideModel = model as unknown as t.ChatModel;
  await run.processStream(
    { messages },
    {
      runName: 'turn',
      configurable: { thread_id: 'conversation', user_id: 'user' },
      version: 'v2',
    },
  );
  /** The overriding model is called without the system message: rebuilt here as sent. */
  const prompt = (await run.Graph!.agentContexts.get('agent')?.systemRunnable?.invoke([])) as
    | BaseMessage[]
    | undefined;
  return {
    requests: model.requests,
    storedContent: contentParts.filter(Boolean),
    system: (prompt ?? []).map(toWire),
  };
}

describe('history rebuilt after a turn with several tool steps', () => {
  it('starts the next turn with exactly the messages the model was sent during the previous one', async () => {
    const firstTurn = await playTurn(
      [new HumanMessage('Look up alpha, then beta, then gamma.')],
      [
        { toolCall: { id: 'call_alpha', name: 'lookup', args: { word: 'alpha' } } },
        {
          text: 'Alpha is found, now beta.',
          toolCall: { id: 'call_beta', name: 'lookup', args: { word: 'beta' } },
        },
        { toolCall: { id: 'call_gamma', name: 'lookup', args: { word: 'gamma' } } },
        { text: 'Alpha, beta and gamma are looked up.' },
      ],
    );
    const lastLiveRequest = firstTurn.requests[firstTurn.requests.length - 1];

    const { messages: restored } = formatAgentMessages(
      [
        { role: 'user', content: 'Look up alpha, then beta, then gamma.' },
        { role: 'assistant', content: firstTurn.storedContent },
        { role: 'user', content: 'Thanks.' },
      ] as Parameters<typeof formatAgentMessages>[0],
      {},
      undefined,
      undefined,
      { legacyContent: true },
    );
    const secondTurn = await playTurn(restored, [{ text: 'You are welcome.' }]);

    const expectedPrefix = [
      ...lastLiveRequest,
      JSON.stringify({ role: 'assistant', content: 'Alpha, beta and gamma are looked up.' }),
    ];
    const sentPrefix = secondTurn.requests[0].slice(0, expectedPrefix.length);
    expect(sentPrefix.join('\n')).toBe(expectedPrefix.join('\n'));
  });
});

const SKILL_CATALOG =
  '# Available skills\n- budget: Builds a monthly budget.\n- plants: Tracks plant watering.';
const CODE_FILES = '- Note: files available to code: /mnt/data/notes.docx';
const memoriesOf = (...facts: string[]) =>
  facts.map((fact, index) => `${index + 1}. ${fact}`).join('\n\n');

/** One turn of a single agent on a custom endpoint, built as initializeAgent, AgentClient and
 *  createRun build it: fixed text at initialize, memories as run context, tail moved, joined. */
async function playTurnWithTail(
  messages: BaseMessage[],
  memories: string,
  steps: ScriptedStep[],
  dynamicToolContextMap: Record<string, unknown> = { execute_code: CODE_FILES },
  now = Date.UTC(2026, 11, 15, 8, 0),
) {
  const agent: Parameters<typeof moveDynamicInstructionsToMessages>[0]['agent'] = {
    provider: Providers.OPENAI,
    endpoint: 'Qwen4-35B-A3B',
    dynamicToolContextMap,
  };
  appendFixedInstructions(agent, memoryToolUsageGuard);
  appendFixedInstructions(agent, SKILL_CATALOG);
  agent.additional_instructions = buildAgentAdditionalInstructions({
    additionalInstructions: agent.additional_instructions ?? undefined,
    sharedRunContext: formatMemoryContext(memories),
  });
  agent.fixedInstructions = [...(agent.fixedInstructions ?? []), memoryInstructions];
  const moved = moveDynamicInstructionsToMessages({
    agent,
    messages,
    tokenCounter: () => 1,
    now,
  });
  const dynamicToolInstructions = Object.values(agent.dynamicToolContextMap ?? {}).join('\n');
  const additional = [dynamicToolInstructions, agent.additional_instructions ?? '']
    .join('\n')
    .trim();
  const turn = await playTurn(moved.messages, steps, additional || undefined);
  const movedTail = [...moved.messages].reverse().find(isMovedTail)?.content;
  return { ...turn, movedTail: String(movedTail ?? '') };
}

const isMovedTail = (message: BaseMessage) =>
  message.additional_kwargs?.source === DYNAMIC_CONTEXT_SOURCE;

/** Bound on the realistic moved tail below: 1 121 characters measured on 15/12, envelope and
 *  date included; the memory instructions back in the tail (291 characters) would exceed it. */
const MAXIMUM_REALISTIC_TAIL_CHARACTERS = 1300;

type ConversationTurn = {
  question: string;
  memories: string;
  steps: ScriptedStep[];
  now: number;
};

/** Plays turns as LibreChat chains them: each turn is rebuilt from the stored rows, with the
 *  tails stored on the responses (`metadata.dynamicContext`), then gets its own tail. */
async function playConversation(turns: ConversationTurn[]) {
  const rows: Array<StoredDynamicContextRow & { role: string; content: unknown }> = [];
  const played: Awaited<ReturnType<typeof playTurnWithTail>>[] = [];
  for (const [index, turn] of turns.entries()) {
    const userMessageId = `user-${index}`;
    rows.push({
      messageId: userMessageId,
      parentMessageId: index === 0 ? null : `answer-${index - 1}`,
      isCreatedByUser: true,
      role: 'user',
      content: turn.question,
    });
    const { messages } = formatAgentMessages(
      rows.map(({ messageId, role, content }) => ({ messageId, role, content })) as Parameters<
        typeof formatAgentMessages
      >[0],
      {},
      undefined,
      undefined,
      { legacyContent: true },
    );
    const restored = restoreStoredDynamicContexts({
      messages,
      history: rows,
      tokenCounter: () => 1,
    });
    const result = await playTurnWithTail(
      restored.messages,
      turn.memories,
      turn.steps,
      undefined,
      turn.now,
    );
    rows.push({
      messageId: `answer-${index}`,
      parentMessageId: userMessageId,
      isCreatedByUser: false,
      role: 'assistant',
      content: result.storedContent,
      metadata: { dynamicContext: result.movedTail },
    });
    played.push(result);
  }
  return played;
}

/**
 * The dynamic tail mixes fixed text (memory tool guard, skill catalog) with text that changes
 * (date, files, memories). The fixed text stays in the system message; each turn's tail is
 * stored with the turn and comes back at the same place, so every turn starts with the last
 * request of the previous one, byte for byte.
 */
describe('dynamic tail over several turns', () => {
  it('starts each turn with the last request of the previous one, tails included', async () => {
    const turns: ConversationTurn[] = [
      {
        question: 'Look up alpha.',
        memories: memoriesOf('Lives in Nantes.'),
        steps: [
          { toolCall: { id: 'call_alpha', name: 'lookup', args: { word: 'alpha' } } },
          { text: 'Alpha is looked up.' },
        ],
        now: Date.UTC(2026, 11, 15, 8, 0),
      },
      {
        question: 'Thanks.',
        memories: memoriesOf('Lives in Nantes.', 'Likes tea.'),
        steps: [{ text: 'You are welcome.' }],
        now: Date.UTC(2026, 11, 15, 8, 5),
      },
      {
        question: 'And beta?',
        memories: memoriesOf('Lives in Nantes.', 'Likes tea.'),
        steps: [
          { toolCall: { id: 'call_beta', name: 'lookup', args: { word: 'beta' } } },
          { text: 'Beta is looked up.' },
        ],
        now: Date.UTC(2026, 11, 16, 7, 30),
      },
    ];
    const played = await playConversation(turns);

    for (let index = 1; index < played.length; index++) {
      const previous = played[index - 1];
      const finalText = turns[index - 1].steps[turns[index - 1].steps.length - 1].text;
      const expectedPrefix = [
        ...previous.system,
        ...previous.requests[previous.requests.length - 1],
        JSON.stringify({ role: 'assistant', content: finalText }),
      ];
      const next = [...played[index].system, ...played[index].requests[0]];
      expect(next.slice(0, expectedPrefix.length).join('\n')).toBe(expectedPrefix.join('\n'));
    }

    const system = played[0].system.join('\n');
    expect(system).toContain(JSON.stringify(memoryToolUsageGuard).slice(1, -1));
    expect(system).toContain(JSON.stringify(SKILL_CATALOG).slice(1, -1));
    expect(system).toContain(JSON.stringify(memoryInstructions).slice(1, -1));
    expect(system).not.toContain('Lives in Nantes.');
    expect(played[1].system).toEqual(played[0].system);
    expect(played[2].system).toEqual(played[0].system);

    const lastTail = played[2].movedTail;
    expect(lastTail).toContain(
      'Current date and time (Europe/Paris): Wednesday, 16 December 2026 at 08:30',
    );
    expect(lastTail).toContain('Likes tea.');
    expect(lastTail).toContain('/mnt/data/notes.docx');
    expect(lastTail).not.toContain('set_memory');
    expect(lastTail).not.toContain('Available skills');
    expect(lastTail).not.toContain('Persistent memory is available');
    /** The first turn's tail is still sent, frozen at its own date. */
    expect(played[2].requests[0].join('\n')).toContain('Tuesday, 15 December 2026 at 09:00');
  });

  /** Measure for the choice of keeping old tails in the history: what one turn's tail weighs. */
  it('moves only the file list and the saved memories with two attached files and five memories', async () => {
    const files = [
      '- Note: The following files are available in the "execute_code" tool environment:',
      '\t- /mnt/data/budget-2026.xlsx (attached by user)',
      '\t- /mnt/data/compte-rendu-reunion.docx (attached by user)',
    ].join('\n');
    const fileSearch =
      '- Note: Semantic search is available through the file_search tool but no files are currently loaded. Request the user to upload documents to search through.';
    const memories = [
      '[2026-12-10]. ["key": "preferences"] [12 tokens]. ["value": "Préfère les réponses courtes, en liste."]',
      '[2026-12-11]. ["key": "city"] [8 tokens]. ["value": "Habite à Nantes."]',
      '[2026-12-12]. ["key": "work"] [15 tokens]. ["value": "Travaille comme infirmière, horaires de nuit."]',
      '[2026-12-13]. ["key": "family"] [14 tokens]. ["value": "Deux enfants, Léa (8 ans) et Tom (5 ans)."]',
      '[2026-12-14]. ["key": "projects"] [16 tokens]. ["value": "Prépare un budget de vacances pour juillet en Bretagne."]',
    ];
    const turn = await playTurnWithTail(
      [new HumanMessage('Fais le point sur le budget.')],
      memoriesOf(...memories),
      [{ text: 'Voici le point.' }],
      { execute_code: files, file_search: fileSearch },
    );

    expect(turn.movedTail).toContain('/mnt/data/compte-rendu-reunion.docx');
    expect(turn.movedTail).toContain('Prépare un budget de vacances');
    expect(turn.movedTail).not.toContain('Persistent memory is available');
    expect(turn.movedTail).not.toContain('set_memory');
    expect(turn.movedTail.length).toBeLessThanOrEqual(MAXIMUM_REALISTIC_TAIL_CHARACTERS);
  });
});
