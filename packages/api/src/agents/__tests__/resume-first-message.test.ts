/**
 * Snotra: a turn resumed after a tool approval keeps the first message of the conversation.
 *
 * On 23/12 the Coder agent paused for an approval in the middle of its tool loop; the first
 * request after the resume had lost the first message of the conversation (a skill prime,
 * before the dynamic context and the question), and llama-server re-read 24 000 tokens. The
 * resume rebuilds the run on a fresh graph and replays the checkpointed messages.
 *
 * The provider is a local OpenAI-compatible server that records every request, so the test
 * reads what would leave LibreChat, not the SDK's internals.
 */
import { z } from 'zod';
import http from 'node:http';
import { tool } from '@langchain/core/tools';
import { MemorySaver } from '@langchain/langgraph';
import { Providers, Run } from '@librechat/agents';
import { HumanMessage } from '@librechat/agents/langchain/messages';
import type { BaseMessage } from '@langchain/core/messages';
import type { AddressInfo } from 'node:net';
import { resolveToolApprovalPolicy } from '~/agents/hitl/policy';
import { buildHITLRunWiring } from '~/agents/hitl/runtime';

type RecordedMessage = { role: string; content: unknown };

/** Ten characters make one token. */
const CHARACTERS_PER_TOKEN = 10;
/** The window of the Coder agent on Qwen4. */
const MAX_CONTEXT_TOKENS = 200_000;
const TRIGGER = { type: 'token_ratio', value: 0.8 } as const;
const GATED_TOOL = 'run_command';
const STEP_RESULT_CHARACTERS = 3_000;

const text = (content: unknown) =>
  typeof content === 'string' ? content : JSON.stringify(content);

/** Answers `freeSteps` free tool calls, then one gated call, then a final text. */
function startProvider(freeSteps: number): Promise<{
  server: http.Server;
  baseURL: string;
  requests: RecordedMessage[][];
}> {
  const requests: RecordedMessage[][] = [];
  let step = 0;
  const server = http.createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => (body += chunk));
    request.on('end', () => {
      const parsed = JSON.parse(body) as { messages: RecordedMessage[] };
      requests.push(parsed.messages);
      step += 1;
      let toolName: string | null = null;
      if (step <= freeSteps) toolName = 'probe';
      else if (step === freeSteps + 1) toolName = GATED_TOOL;
      const message =
        toolName == null
          ? { role: 'assistant', content: 'done' }
          : {
              role: 'assistant',
              content: `step ${step}`,
              tool_calls: [
                {
                  id: `call_${step}`,
                  type: 'function',
                  function: { name: toolName, arguments: '{}' },
                },
              ],
            };
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(
        JSON.stringify({
          id: `fake_${requests.length}`,
          object: 'chat.completion',
          created: 1,
          model: 'fake',
          choices: [{ index: 0, message, finish_reason: toolName != null ? 'tool_calls' : 'stop' }],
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

const probe = tool(async () => 'p'.repeat(STEP_RESULT_CHARACTERS), {
  name: 'probe',
  description: 'Returns a fixed result.',
  schema: z.object({}),
});
const gated = tool(async () => 'g'.repeat(STEP_RESULT_CHARACTERS), {
  name: GATED_TOOL,
  description: 'Runs a command, after approval.',
  schema: z.object({}),
});

const tokenCounter = (message: BaseMessage) =>
  Math.ceil(text(message.content).length / CHARACTERS_PER_TOKEN);

/** Built as `chatCompletion` builds the run, then rebuilt as `resumeCompletion` does. */
async function createAgentRun(
  baseURL: string,
  conversationId: string,
  checkpointer: MemorySaver,
  indexTokenCountMap?: Record<string, number>,
) {
  const hitl = buildHITLRunWiring(
    resolveToolApprovalPolicy({ endpoint: { enabled: true, ask: [GATED_TOOL] } } as never),
    { userId: 'user', conversationId, appConfig: {} } as never,
  );
  return Run.create({
    runId: 'response',
    skipCleanup: true,
    tokenCounter,
    indexTokenCountMap,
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
          tools: [probe, gated],
          maxContextTokens: MAX_CONTEXT_TOKENS,
          summarizationEnabled: true,
          summarizationConfig: { provider: Providers.OPENAI, model: 'fake', trigger: TRIGGER },
        },
      ],
      compileOptions: { checkpointer },
    },
    ...(hitl && { humanInTheLoop: hitl.humanInTheLoop, hooks: hitl.hooks }),
  } as never);
}

const runConfig = (conversationId: string) =>
  ({
    configurable: { thread_id: conversationId, checkpoint_ns: '' },
    version: 'v2',
    recursionLimit: 200,
  }) as never;

/** A first turn with a chosen skill: [skill prime, dynamic context, question]. */
function firstTurn(): { messages: BaseMessage[]; indexTokenCountMap: Record<string, number> } {
  const messages = [
    new HumanMessage({
      content: 'skill body '.padEnd(6_500, 's'),
      additional_kwargs: { isMeta: true, source: 'skill', trigger: 'manual', skillName: 'deploy' },
    }),
    new HumanMessage({
      content: 'dynamic context '.padEnd(12_000, 'd'),
      additional_kwargs: { isMeta: true, source: 'dynamic_context' },
    }),
    new HumanMessage('the question'),
  ];
  return {
    messages,
    indexTokenCountMap: Object.fromEntries(
      messages.map((message, index) => [String(index), tokenCounter(message)]),
    ),
  };
}

describe('resume after a tool approval (Snotra)', () => {
  jest.setTimeout(30_000);

  it.each([0, 3])(
    'starts the first request after the resume with the request before the pause (%i free steps first)',
    async (freeSteps) => {
      const { server, baseURL, requests } = await startProvider(freeSteps);
      try {
        const conversationId = `resume-first-message-${freeSteps}`;
        const checkpointer = new MemorySaver();
        const { messages, indexTokenCountMap } = firstTurn();

        const run = await createAgentRun(baseURL, conversationId, checkpointer, indexTokenCountMap);
        await run.processStream({ messages }, runConfig(conversationId));
        const interrupt = run.getInterrupt();
        expect(interrupt?.payload?.type).toBe('tool_approval');
        const beforePause = requests[requests.length - 1];
        const pauseRequestCount = requests.length;

        const resumed = await createAgentRun(baseURL, conversationId, checkpointer);
        await resumed.resume(
          { [`call_${freeSteps + 1}`]: { type: 'approve' } } as never,
          {
            ...(runConfig(conversationId) as object),
          } as never,
        );

        expect(requests.length).toBe(pauseRequestCount + 1);
        const afterResume = requests[pauseRequestCount];
        expect(afterResume.slice(0, beforePause.length)).toEqual(beforePause);
        expect(afterResume.length).toBe(beforePause.length + 2);
      } finally {
        server.close();
      }
    },
  );
});
