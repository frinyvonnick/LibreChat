/**
 * Snotra: compact before pruning, and keep the cut still when compaction fails.
 *
 * A prefix-cached server (llama-server) re-reads a prompt from the first
 * message that differs from the one it holds. `@librechat/agents` summarized
 * only after a prune had already dropped the oldest messages, and when the
 * summary failed it re-pruned at every step: each request started one message
 * later, and Qwen4 re-read the whole conversation (about 340 000 tokens for
 * the Coder agent on 22/12). `scripts/snotra-patch-agents.mts` makes the graph
 * summarize as soon as `summarization.trigger` is reached, lets the summary
 * cut inside a long last turn, holds the prune cut until the budget is reached
 * again (cutting down to a named low level), and logs every summary exit
 * without a summary at `warn` with its cause.
 *
 * The provider is a local OpenAI-compatible server that records every request,
 * so the tests read what would leave LibreChat, not the SDK's internals.
 */
import { z } from 'zod';
import http from 'node:http';
import { tool } from '@langchain/core/tools';
import { GraphEvents, Providers, Run } from '@librechat/agents';
import { AIMessage, HumanMessage, ToolMessage } from '@librechat/agents/langchain/messages';
import type { BaseMessage } from '@langchain/core/messages';
import type { AddressInfo } from 'node:net';

type RecordedMessage = { role: string; content: unknown };
type RecordedRequest = { messages: RecordedMessage[]; isSummary: boolean };
type AgentLog = { level: string; scope?: string; message?: string; data?: Record<string, unknown> };

const SUMMARY_TEXT = 'Earlier turns, summarized.';
/** Ten characters make one token. */
const CHARACTERS_PER_TOKEN = 10;
const MAX_CONTEXT_TOKENS = 10_000;
/** The ratio the Snotra configuration sets (`summarization.trigger` of `librechat.yaml`). */
const TRIGGER = { type: 'token_ratio', value: 0.8 } as const;
/** Each agent step adds one tool call (about 16 tokens) and its result (40 tokens). */
const STEP_RESULT_CHARACTERS = 400;

const text = (content: unknown) =>
  typeof content === 'string' ? content : JSON.stringify(content);

function startProvider(agentSteps: number): Promise<{
  server: http.Server;
  baseURL: string;
  requests: RecordedRequest[];
}> {
  const requests: RecordedRequest[] = [];
  let step = 0;
  const server = http.createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => (body += chunk));
    request.on('end', () => {
      const parsed = JSON.parse(body) as { messages: RecordedMessage[] };
      const last = parsed.messages[parsed.messages.length - 1];
      const isSummary = last.role === 'user' && /summar/i.test(text(last.content));
      requests.push({ messages: parsed.messages, isSummary });
      let message: Record<string, unknown>;
      if (isSummary) message = { role: 'assistant', content: SUMMARY_TEXT };
      else if (step < agentSteps) {
        step += 1;
        message = {
          role: 'assistant',
          content: `step ${step}`,
          tool_calls: [
            { id: `step_${step}`, type: 'function', function: { name: 'probe', arguments: '{}' } },
          ],
        };
      } else message = { role: 'assistant', content: 'done' };
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(
        JSON.stringify({
          id: `fake_${requests.length}`,
          object: 'chat.completion',
          created: 1,
          model: 'fake',
          choices: [
            {
              index: 0,
              message,
              finish_reason: message.tool_calls != null ? 'tool_calls' : 'stop',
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

const probe = tool(async () => 'r'.repeat(STEP_RESULT_CHARACTERS), {
  name: 'probe',
  description: 'Returns a fixed result.',
  schema: z.object({}),
});

/** A callback that refuses the summarization call before it leaves, as a content filter would. */
const refuseSummaryBeforeSend = {
  name: 'refuse-summary-before-send',
  raiseError: true,
  awaitHandlers: true,
  handleChatModelStart() {
    throw new Error('refused before send');
  },
};

async function runAgent(
  baseURL: string,
  runId: string,
  messages: BaseMessage[],
  summarizationConfig: Record<string, unknown>,
  /** A next turn on the same run, as a reused graph would get it. */
  nextTurn?: BaseMessage[],
): Promise<AgentLog[]> {
  const logs: AgentLog[] = [];
  const run = await Run.create({
    runId,
    skipCleanup: true,
    tokenCounter: (message: BaseMessage) =>
      Math.ceil(
        (text(message.content).length + ((message as AIMessage).tool_calls?.length ? 60 : 0)) /
          CHARACTERS_PER_TOKEN,
      ),
    customHandlers: {
      [GraphEvents.ON_AGENT_LOG]: {
        handle: (_event: string, data: unknown) => logs.push(data as AgentLog),
      },
    },
    graphConfig: {
      type: 'standard',
      agents: [
        {
          agentId: 'agent',
          provider: Providers.OPENAI,
          clientOptions: {
            model: 'fake',
            apiKey: 'test-key',
            streaming: false,
            configuration: { baseURL },
          },
          instructions: 'You are a test agent.',
          tools: [probe],
          maxContextTokens: MAX_CONTEXT_TOKENS,
          summarizationEnabled: true,
          summarizationConfig: {
            provider: Providers.OPENAI,
            model: 'fake',
            ...summarizationConfig,
          },
        },
      ],
    },
  } as never);
  const config = { configurable: { thread_id: runId }, version: 'v2', recursionLimit: 200 };
  await run.processStream({ messages }, config as never);
  if (nextTurn != null) await run.processStream({ messages: nextTurn }, config as never);
  return logs;
}

function turns(count: number, characters: number): BaseMessage[] {
  return Array.from({ length: count }, (_, index) => [
    new HumanMessage(`question ${index} `.padEnd(characters, 'q')),
    new AIMessage(`answer ${index} `.padEnd(characters, 'a')),
  ]).flat();
}

const firstNonSystem = (request: RecordedRequest) =>
  text(request.messages.find((message) => message.role !== 'system')?.content).slice(0, 14);

describe('compaction before pruning (Snotra)', () => {
  it('summarizes before any pruned request, from the prefix of the request before it, then keeps the new start', async () => {
    /** 7 200 tokens of history: under the trigger (8 000), it crosses it after a few steps,
     *  long before the pruning budget (9 500). */
    const provider = await startProvider(30);
    try {
      const history = [...turns(9, 4_000), new HumanMessage('question 9 '.padEnd(1_000, 'q'))];
      await runAgent(provider.baseURL, 'preventive', history, { trigger: TRIGGER });
      const summaryIndex = provider.requests.findIndex((request) => request.isSummary);
      expect(summaryIndex).toBeGreaterThan(0);

      /** No request before the summary dropped the oldest question. */
      for (const request of provider.requests.slice(0, summaryIndex))
        expect(firstNonSystem(request)).toBe('question 0 qqq');

      /** The summary request starts with the request before it: the server reads it from cache. */
      const previous = provider.requests[summaryIndex - 1].messages;
      expect(provider.requests[summaryIndex].messages.slice(0, previous.length)).toEqual(previous);

      /** Then the summary and the recent turns, and five steps that keep that start. */
      const after = provider.requests.slice(summaryIndex + 1, summaryIndex + 7);
      expect(after).toHaveLength(6);
      expect(after.every((request) => !request.isSummary)).toBe(true);
      expect(JSON.stringify(after[0].messages)).toContain(SUMMARY_TEXT);
      expect(JSON.stringify(after[0].messages)).not.toContain('question 0 q');
      for (let index = 1; index < after.length; index++)
        expect(after[index].messages.slice(0, after[index - 1].messages.length)).toEqual(
          after[index - 1].messages,
        );
    } finally {
      provider.server.close();
    }
  });

  it('summarizes the old part of a very long last turn', async () => {
    const provider = await startProvider(0);
    try {
      /** One short earlier turn, then a last turn of 150 tool calls (8 400 tokens). */
      const longTurn: BaseMessage[] = [new HumanMessage('question 1 '.padEnd(500, 'q'))];
      for (let index = 0; index < 150; index++) {
        longTurn.push(
          new AIMessage({
            content: `call ${index} `.padEnd(100, 'c'),
            tool_calls: [{ id: `call_${index}`, name: 'probe', args: {} }],
          }),
          new ToolMessage({
            content: `result ${index} `.padEnd(STEP_RESULT_CHARACTERS, 'r'),
            tool_call_id: `call_${index}`,
            name: 'probe',
          }),
        );
      }
      const history = [...turns(1, 500), ...longTurn];
      await runAgent(provider.baseURL, 'long-turn', history, { trigger: TRIGGER });
      const summaryIndex = provider.requests.findIndex((request) => request.isSummary);
      expect(summaryIndex).toBeGreaterThanOrEqual(0);
      const after = provider.requests[summaryIndex + 1];
      expect(JSON.stringify(after.messages)).toContain(SUMMARY_TEXT);
      /** The summarized part reaches into the last turn: its first tool results left. */
      expect(JSON.stringify(after.messages)).not.toContain('result 0 r');
      expect(after.messages.length).toBeLessThan(history.length / 2);
    } finally {
      provider.server.close();
    }
  });

  it('keeps the cut still when the summary fails, and says why at warn', async () => {
    const provider = await startProvider(30);
    try {
      /** 8 900 tokens of small turns: a few steps push it over the pruning budget (9 500). */
      const history = [...turns(88, 500), new HumanMessage('question 88 '.padEnd(1_000, 'q'))];
      const logs = await runAgent(provider.baseURL, 'failing-summary', history, {
        parameters: { callbacks: [refuseSummaryBeforeSend] },
      });
      const agentRequests = provider.requests.filter((request) => !request.isSummary);
      const starts = agentRequests.map(firstNonSystem);
      const firstCut = starts.findIndex((start) => start !== 'question 0 qqq');
      expect(firstCut).toBeGreaterThan(0);
      /** After the first cut, every request starts at the same message. */
      const afterCut = starts.slice(firstCut);
      expect(afterCut.length).toBeGreaterThanOrEqual(10);
      expect(new Set(afterCut).size).toBe(1);

      /** Each failed attempt ends on a warn that names its cause, and so does every later
       *  step that skips the summary once the per-run cap is reached. */
      const exits = logs.filter(
        (log) => log.level === 'warn' && /keeping history unchanged/.test(log.message ?? ''),
      );
      expect(exits.length).toBeGreaterThan(0);
      for (const exit of exits) expect(exit.data?.errorCode).toEqual(expect.any(String));
      expect(logs).toContainEqual(
        expect.objectContaining({
          level: 'warn',
          scope: 'graph',
          data: expect.objectContaining({ errorCode: 'exhausted' }),
        }),
      );
    } finally {
      provider.server.close();
    }
  });

  it('never drops a message that fits the budget: the next turn on the same run goes whole', async () => {
    const provider = await startProvider(30);
    try {
      const history = [...turns(88, 500), new HumanMessage('question 88 '.padEnd(1_000, 'q'))];
      const nextTurn = [...turns(40, 500), new HumanMessage('question 40 '.padEnd(1_000, 'q'))];
      await runAgent(
        provider.baseURL,
        'held-cut-next-turn',
        history,
        { parameters: { callbacks: [refuseSummaryBeforeSend] } },
        nextTurn,
      );
      const agentRequests = provider.requests.filter((request) => !request.isSummary);
      /** The first turn held a cut. */
      expect(agentRequests.some((request) => firstNonSystem(request) !== 'question 0 qqq')).toBe(
        true,
      );
      const last = agentRequests[agentRequests.length - 1];
      expect(last.messages.filter((message) => message.role !== 'system')).toHaveLength(
        nextTurn.length,
      );
    } finally {
      provider.server.close();
    }
  });

  it('says at warn why it did not summarize when the recent turns cover everything', async () => {
    const provider = await startProvider(0);
    try {
      const logs = await runAgent(
        provider.baseURL,
        'nothing-to-summarize',
        [new HumanMessage('question 0 '.padEnd(85_000, 'q'))],
        { trigger: TRIGGER },
      );
      expect(provider.requests.filter((request) => request.isSummary)).toHaveLength(0);
      expect(logs).toContainEqual(
        expect.objectContaining({
          level: 'warn',
          scope: 'summarize',
          data: expect.objectContaining({ errorCode: 'nothing_to_summarize' }),
        }),
      );
    } finally {
      provider.server.close();
    }
  });
});
