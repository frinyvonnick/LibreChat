/**
 * Snotra: a compaction request keeps the prefix of the request before it.
 *
 * A prefix-cached server (llama-server) re-reads a prompt from the first
 * message that differs from the one it holds. `@librechat/agents` used to send
 * the summarizer the pruned window, which starts after the oldest messages:
 * the summarization request differed from the previous one at its first
 * message, and Qwen4 re-read the whole conversation (about 400 000 tokens for
 * the Coder agent on 22/12). `scripts/snotra-patch-agents.mts` makes it send
 * the unpruned history.
 *
 * The provider is a local OpenAI-compatible server that records every request,
 * so the test reads what would leave LibreChat, not the SDK's internals.
 */
import http from 'node:http';
import { Providers, Run } from '@librechat/agents';
import { HumanMessage, AIMessage } from '@librechat/agents/langchain/messages';
import type { BaseMessage } from '@langchain/core/messages';
import type { AddressInfo } from 'node:net';

type RecordedMessage = { role: string; content: unknown };

const SUMMARY_TEXT = 'Earlier turns, summarized.';
const ANSWER_TEXT = 'ok';
/** Ten characters make one token: four turns and a question of 100 tokens each fit in
 *  the window, a later question of 1 200 tokens does not. */
const CHARACTERS_PER_TOKEN = 10;
const MAX_CONTEXT_TOKENS = 2_000;
const TURN_CHARACTERS = 1_000;
const OVERFLOWING_CHARACTERS = 12_000;

function startProvider(): Promise<{
  server: http.Server;
  baseURL: string;
  requests: RecordedMessage[][];
}> {
  const requests: RecordedMessage[][] = [];
  const server = http.createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => (body += chunk));
    request.on('end', () => {
      const parsed = JSON.parse(body) as { messages: RecordedMessage[]; stream?: boolean };
      requests.push(parsed.messages);
      const last = parsed.messages[parsed.messages.length - 1];
      const isSummarization =
        typeof last.content === 'string' && /summar/i.test(last.content as string);
      const text = isSummarization ? SUMMARY_TEXT : ANSWER_TEXT;
      if (parsed.stream === true) {
        response.writeHead(200, { 'Content-Type': 'text/event-stream' });
        const chunk = (delta: Record<string, unknown>, finish: string | null) =>
          `data: ${JSON.stringify({
            id: 'fake',
            object: 'chat.completion.chunk',
            created: 1,
            model: 'fake',
            choices: [{ index: 0, delta, finish_reason: finish }],
          })}\n\n`;
        response.write(chunk({ role: 'assistant', content: text }, null));
        response.write(chunk({}, 'stop'));
        response.end('data: [DONE]\n\n');
        return;
      }
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(
        JSON.stringify({
          id: 'fake',
          object: 'chat.completion',
          created: 1,
          model: 'fake',
          choices: [
            {
              index: 0,
              message: { role: 'assistant', content: text },
              finish_reason: 'stop',
            },
          ],
        }),
      );
    });
  });
  return new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () =>
      resolve({
        server,
        requests,
        baseURL: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`,
      }),
    ),
  );
}

function turn(index: number, characters: number): BaseMessage[] {
  return [
    new HumanMessage(`question ${index} `.padEnd(characters, 'q')),
    new AIMessage(`answer ${index} `.padEnd(characters, 'a')),
  ];
}

async function runOnce(baseURL: string, runId: string, messages: BaseMessage[]): Promise<void> {
  const clientOptions = {
    model: 'fake',
    apiKey: 'test-key',
    streaming: false,
    configuration: { baseURL },
  };
  const run = await Run.create({
    runId,
    skipCleanup: true,
    tokenCounter: (message: BaseMessage) =>
      Math.ceil(
        (typeof message.content === 'string'
          ? message.content.length
          : JSON.stringify(message.content).length) / CHARACTERS_PER_TOKEN,
      ),
    graphConfig: {
      type: 'standard',
      agents: [
        {
          agentId: 'agent',
          provider: Providers.OPENAI,
          clientOptions,
          instructions: 'You are a test agent.',
          maxContextTokens: MAX_CONTEXT_TOKENS,
          summarizationEnabled: true,
          summarizationConfig: { provider: Providers.OPENAI, model: 'fake' },
        },
      ],
    },
  });
  await run.processStream({ messages }, { configurable: { thread_id: runId }, version: 'v2' });
}

describe('compaction request prefix (Snotra)', () => {
  let provider: Awaited<ReturnType<typeof startProvider>>;
  beforeAll(async () => {
    provider = await startProvider();
  });
  afterAll(() => provider.server.close());

  it('starts the summarization request with the messages of the request before it', async () => {
    const history = [1, 2, 3, 4].flatMap((index) => turn(index, TURN_CHARACTERS));
    const firstQuestion = new HumanMessage('question 5 '.padEnd(TURN_CHARACTERS, 'q'));
    await runOnce(provider.baseURL, 'prefix-first', [...history, firstQuestion]);
    expect(provider.requests).toHaveLength(1);
    const previous = provider.requests[0];

    const overflowingQuestion = new HumanMessage('question 6 '.padEnd(OVERFLOWING_CHARACTERS, 'q'));
    await runOnce(provider.baseURL, 'prefix-second', [
      ...history,
      firstQuestion,
      new AIMessage(ANSWER_TEXT),
      overflowingQuestion,
    ]);
    const summarization = provider.requests[1];
    const summarizationLast = summarization[summarization.length - 1];
    expect(String(summarizationLast.content)).toMatch(/summar/i);
    /** Role and opening words of each message: enough to name the first that differs. */
    const outline = (messages: RecordedMessage[]) =>
      messages.map(({ role, content }) => `${role}: ${String(content).slice(0, 12)}`);
    expect(outline(summarization.slice(0, previous.length))).toEqual(outline(previous));
    expect(summarization.slice(0, previous.length)).toEqual(previous);

    /** The compaction still does its job: the next request carries the summary and the
     *  latest question, not the summarized turns. */
    const afterSummary = outline(provider.requests[2]).join('\n');
    expect(JSON.stringify(provider.requests[2])).toContain(SUMMARY_TEXT);
    expect(afterSummary).toContain('user: question 6 q');
    expect(afterSummary).not.toContain('user: question 1 q');
  });
});
