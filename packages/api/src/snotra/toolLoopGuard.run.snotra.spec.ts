/**
 * Fork (snotra) tool-loop-guard, through a real run: on 29/12 the SRE agent called
 * `get_application_access_control_mcp_logto` 19 times in 60 s with the same arguments, for a
 * result that never changed. It saw the loop and could not leave it. The guard answers the
 * repeated call itself, then stops the run.
 */
import { z } from 'zod';
import { trace } from '@opentelemetry/api';
import { tool } from '@langchain/core/tools';
import { logger } from '@librechat/data-schemas';
import { tracing } from '@opentelemetry/sdk-node';
import { HumanMessage } from '@langchain/core/messages';
import { ChatGenerationChunk } from '@langchain/core/outputs';
import { AIMessageChunk } from '@librechat/agents/langchain/messages';
import { FakeChatModel, GraphEvents, Providers } from '@librechat/agents';
import type { BaseMessage } from '@librechat/agents/langchain/messages';
import type { EventHandler } from '@librechat/agents';
import { createToolExecuteHandler } from '~/agents/handlers';
import { createRun } from '~/agents/run';

const LOGTO_TOOL = 'get_application_access_control_mcp_logto';
const SECRET_ARGUMENT = 'app-7f3c-secret-looking-id';
const ACCESS_CONTROL = 'roles: [admin], mfa: required';

function text(message: BaseMessage): string {
  return typeof message.content === 'string' ? message.content : JSON.stringify(message.content);
}

/**
 * Calls the Logto tool again and again. A `yielding` model answers the person once it reads the
 * guard's redirect; a stubborn one keeps calling. `vary` changes the argument on every call.
 */
class Looping extends FakeChatModel {
  calls = 0;
  readonly seen: string[] = [];

  constructor(private readonly mode: 'yielding' | 'stubborn' | 'vary') {
    super({ responses: ['unused'] });
  }

  async *_streamResponseChunks(messages: BaseMessage[]): AsyncGenerator<ChatGenerationChunk> {
    this.calls++;
    const last = messages[messages.length - 1];
    if (last?.getType() === 'tool') {
      this.seen.push(text(last));
    }
    if (this.mode === 'yielding' && last != null && text(last).includes('Not run')) {
      yield this._createResponseChunk('Here is the access control I found.');
      return;
    }
    if (this.mode === 'vary' && this.calls > 6) {
      yield this._createResponseChunk('Done.');
      return;
    }
    const appId = this.mode === 'vary' ? `${SECRET_ARGUMENT}-${this.calls}` : SECRET_ARGUMENT;
    yield new ChatGenerationChunk({
      text: '',
      message: new AIMessageChunk({
        content: '',
        tool_call_chunks: [
          { id: `call_${this.calls}`, name: LOGTO_TOOL, args: JSON.stringify({ appId }), index: 0 },
        ],
      }),
    });
  }
}

async function loop(mode: 'yielding' | 'stubborn' | 'vary', snotra: Record<string, unknown> = {}) {
  let executed = 0;
  const logto = tool(
    async () => {
      executed++;
      return ACCESS_CONTROL;
    },
    {
      name: LOGTO_TOOL,
      description: 'Read the access control of a Logto application.',
      schema: z.object({ appId: z.string() }),
    },
  );
  const agent = {
    id: 'sre',
    name: 'sre',
    provider: Providers.OPENAI,
    endpoint: Providers.OPENAI,
    instructions: 'You are sre.',
    tools: [],
    maxContextTokens: 100_000,
    recursion_limit: 200,
    model_parameters: { model: 'gpt-4o', apiKey: 'test' },
    toolDefinitions: [
      {
        name: LOGTO_TOOL,
        description: 'Read the access control of a Logto application.',
        parameters: { type: 'object', properties: { appId: { type: 'string' } } },
      },
    ],
  };
  const handlers: Record<string, EventHandler> = {
    [GraphEvents.ON_TOOL_EXECUTE]: createToolExecuteHandler({
      loadTools: async () => ({ loadedTools: [logto] }),
    }),
  };
  const messages = [new HumanMessage('Montre-moi le contrôle d’accès de l’application.')];
  const run = await createRun({
    agents: [agent] as never,
    messages,
    runId: `loop-${mode}`,
    conversationId: `loop-${mode}-conversation`,
    signal: new AbortController().signal,
    customHandlers: handlers,
    streaming: true,
    streamUsage: true,
    appConfig: { config: { snotra } } as never,
  });
  if (!run.Graph) throw new Error('Missing graph');
  const model = new Looping(mode);
  run.Graph.overrideModel = model;
  await run.processStream(
    { messages },
    {
      configurable: { thread_id: `loop-${mode}-conversation` },
      recursionLimit: 200,
      version: 'v2',
    },
  );
  return { executed, model, haltReason: run.getHaltReason() };
}

describe('the same tool called again and again with the same arguments (fork snotra)', () => {
  const exporter = new tracing.InMemorySpanExporter();
  const provider = new tracing.BasicTracerProvider({
    spanProcessors: [new tracing.SimpleSpanProcessor(exporter)],
  });

  beforeAll(() => {
    trace.setGlobalTracerProvider(provider);
  });

  afterAll(async () => {
    await provider.shutdown();
    trace.disable();
  });

  beforeEach(() => {
    exporter.reset();
    jest.spyOn(logger, 'info').mockImplementation(() => logger);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('answers the fourth identical call itself, with the last result and the ways out', async () => {
    const { executed, model, haltReason } = await loop('yielding');

    expect(executed).toBe(3);
    const redirect = model.seen[model.seen.length - 1];
    expect(redirect).toContain('Not run');
    expect(redirect).toContain('same result');
    expect(redirect).toContain(ACCESS_CONTROL);
    expect(redirect).toContain('answer the user');
    expect(redirect).toContain('try another tool');
    expect(redirect).toContain('ask the user');
    expect(haltReason).toBeUndefined();
  }, 60_000);

  it('stops the run past the stop threshold, with a clear message', async () => {
    const warn = jest.spyOn(logger, 'warn').mockImplementation(() => logger);

    const { executed, model, haltReason } = await loop('stubborn');

    expect(executed).toBe(3);
    /** Three runs, two redirects, then the sixth call stops the run before another model call. */
    expect(model.calls).toBe(6);
    expect(haltReason).toBe('tool_loop');
    const lines = warn.mock.calls.map((call) => String(call[0]));
    expect(lines.some((line) => line.includes('Run stopped') && line.includes(LOGTO_TOOL))).toBe(
      true,
    );
  }, 60_000);

  it('reads both thresholds from librechat.yaml', async () => {
    const { executed, model, haltReason } = await loop('stubborn', {
      toolLoopGuard: { identicalResultsBeforeRedirect: 2, identicalCallsBeforeStop: 3 },
    });

    expect(executed).toBe(2);
    expect(model.calls).toBe(4);
    expect(haltReason).toBe('tool_loop');
  }, 60_000);

  it('runs every call whose arguments change', async () => {
    const { executed, haltReason } = await loop('vary');

    expect(executed).toBe(6);
    expect(haltReason).toBeUndefined();
  }, 60_000);

  it('puts the same argument fingerprint, never the value, on the span of each repeated call', async () => {
    await loop('yielding');

    const spans = exporter.getFinishedSpans().filter((span) => span.name === 'tool.call');
    expect(spans).toHaveLength(4);
    const fingerprints = new Set(
      spans.map((span) => span.attributes['tool.arguments.fingerprint']),
    );
    expect(fingerprints.size).toBe(1);
    expect([...fingerprints][0]).toMatch(/^[0-9a-f]{16}$/);
    expect(spans.map((span) => span.attributes['tool.loop.outcome'])).toEqual([
      'executed',
      'executed',
      'executed',
      'redirected',
    ]);
    expect(JSON.stringify(spans.map((span) => span.attributes))).not.toContain(SECRET_ARGUMENT);
  }, 60_000);
});
