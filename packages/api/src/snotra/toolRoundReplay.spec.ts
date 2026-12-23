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

/**
 * Fork (snotra): a prompt-caching server (llama.cpp, vLLM) reuses the longest common prefix of two requests.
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
