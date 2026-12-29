/**
 * Fork (snotra) tool-loop-guard, through a real run: on 29/12 the SRE agent called
 * `get_application_access_control_mcp_logto` 19 times in 60 s with the same arguments, for a
 * result that never changed. It saw the loop and could not leave it. The guard answers the
 * repeated call itself, then stops the run and tells the person why.
 */
import { z } from 'zod';
import { createHash } from 'node:crypto';
import { trace } from '@opentelemetry/api';
import { tool } from '@langchain/core/tools';
import { logger } from '@librechat/data-schemas';
import { tracing } from '@opentelemetry/sdk-node';
import { HumanMessage } from '@langchain/core/messages';
import { ChatGenerationChunk } from '@langchain/core/outputs';
import { AIMessageChunk } from '@librechat/agents/langchain/messages';
import { FakeChatModel, GraphEvents, Providers } from '@librechat/agents';
import type { BaseMessage } from '@librechat/agents/langchain/messages';
import type { EventHandler, HookRegistry } from '@librechat/agents';
import { createToolExecuteHandler } from '~/agents/handlers';
import { appendToolLoopNotice } from './toolLoopGuard';
import { createRun } from '~/agents/run';

const LOGTO_TOOL = 'get_application_access_control_mcp_logto';
const SECRET_ARGUMENT = 'app-7f3c-secret-looking-id';
const ACCESS_CONTROL = 'roles: [admin], mfa: required';
const IN_PROGRESS = 'status: in_progress';
const FINISHED = 'status: finished';
/** More than the default window of 20 s: a poll that waits this long between its reads. */
const POLL_PAUSE_MILLISECONDS = 30_000;

type Mode = 'yielding' | 'stubborn' | 'vary' | 'polling' | 'alternate';

function text(message: BaseMessage): string {
  return typeof message.content === 'string' ? message.content : JSON.stringify(message.content);
}

/**
 * Calls the Logto tool again and again. A `yielding` model answers the person once it reads the
 * guard's redirect; a stubborn one keeps calling. `vary` changes the argument on every call,
 * `alternate` switches between two arguments, `polling` stops once the status is finished.
 */
class Looping extends FakeChatModel {
  calls = 0;
  readonly seen: string[] = [];

  constructor(
    private readonly mode: Mode,
    /** A polling agent waits before each read; the test moves the clock instead of sleeping. */
    private readonly pause: () => void = () => undefined,
  ) {
    super({ responses: ['unused'] });
  }

  private argument(): string {
    if (this.mode === 'vary') return `${SECRET_ARGUMENT}-${this.calls}`;
    if (this.mode === 'alternate') return `${SECRET_ARGUMENT}-${this.calls % 2}`;
    return SECRET_ARGUMENT;
  }

  async *_streamResponseChunks(messages: BaseMessage[]): AsyncGenerator<ChatGenerationChunk> {
    this.calls++;
    const last = messages[messages.length - 1];
    if (last?.getType() === 'tool') {
      this.seen.push(text(last));
    }
    const lastText = last == null ? '' : text(last);
    const done =
      (this.mode === 'yielding' && lastText.includes('Not run')) ||
      (this.mode === 'polling' && lastText.includes(FINISHED)) ||
      ((this.mode === 'vary' || this.mode === 'alternate') && this.calls > 6);
    if (done) {
      yield this._createResponseChunk('Here is what I found.');
      return;
    }
    this.pause();
    yield new ChatGenerationChunk({
      text: '',
      message: new AIMessageChunk({
        content: '',
        tool_call_chunks: [
          {
            id: `call_${this.calls}`,
            name: LOGTO_TOOL,
            args: JSON.stringify({ appId: this.argument() }),
            index: 0,
          },
        ],
      }),
    });
  }
}

async function loop(mode: Mode, snotra: Record<string, unknown> = {}) {
  let executed = 0;
  let clock = Date.now();
  if (mode === 'polling') {
    jest.spyOn(Date, 'now').mockImplementation(() => clock);
  }
  const logto = tool(
    async () => {
      executed++;
      if (mode !== 'polling') return ACCESS_CONTROL;
      return executed > 3 ? FINISHED : IN_PROGRESS;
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
  const runId = `loop-${mode}`;
  const messages = [new HumanMessage('Montre-moi le contrôle d’accès de l’application.')];
  const run = await createRun({
    agents: [agent] as never,
    messages,
    runId,
    conversationId: `${runId}-conversation`,
    signal: new AbortController().signal,
    customHandlers: handlers,
    streaming: true,
    streamUsage: true,
    appConfig: { config: { snotra } } as never,
  });
  if (!run.Graph) throw new Error('Missing graph');
  const hooks = (run as unknown as { hookRegistry?: HookRegistry }).hookRegistry;
  const resultAltering = hooks?.hasResultAlteringHooks(runId) === true;
  const model = new Looping(mode, () => {
    if (mode === 'polling') clock += POLL_PAUSE_MILLISECONDS;
  });
  run.Graph.overrideModel = model;
  await run.processStream(
    { messages },
    { configurable: { thread_id: `${runId}-conversation` }, recursionLimit: 200, version: 'v2' },
  );
  /** What `client.js` does once the run settles: the parts of the answer the person reads. */
  const contentParts: Array<Record<string, unknown>> = [];
  appendToolLoopNotice(run, contentParts);
  return { executed, model, haltReason: run.getHaltReason(), resultAltering, contentParts };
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
    const { executed, model, haltReason, contentParts } = await loop('yielding');

    expect(executed).toBe(3);
    const redirect = model.seen[model.seen.length - 1];
    expect(redirect).toContain('Not run');
    expect(redirect).toContain('same result');
    expect(redirect).toContain(ACCESS_CONTROL);
    expect(redirect).toContain('answer the user');
    expect(redirect).toContain('try another tool');
    expect(redirect).toContain('ask the user');
    expect(haltReason).toBeUndefined();
    expect(contentParts).toEqual([]);
  }, 60_000);

  it('stops the run past the stop threshold, and tells the person why in French', async () => {
    const { executed, model, haltReason, contentParts } = await loop('stubborn');

    expect(executed).toBe(3);
    /** Three runs, two redirects, then the sixth call stops the run before another model call. */
    expect(model.calls).toBe(6);
    expect(haltReason).toBe('tool_loop');
    expect(contentParts).toEqual([
      {
        type: 'text',
        text: expect.stringContaining(
          `J'ai arrêté ce tour : l'outil « ${LOGTO_TOOL} » a été appelé 6 fois de suite`,
        ),
      },
    ]);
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

  it('lets a poll that waits between its reads go on until the status changes', async () => {
    const { executed, model, haltReason } = await loop('polling');

    expect(executed).toBe(4);
    expect(model.seen.some((seen) => seen.includes('Not run'))).toBe(false);
    expect(haltReason).toBeUndefined();
  }, 60_000);

  it('keeps eager tool execution on: the run carries no result-altering hook', async () => {
    const { resultAltering } = await loop('vary');

    expect(resultAltering).toBe(false);
  }, 60_000);

  it('does not catch two calls that alternate (known limit)', async () => {
    const { executed, haltReason } = await loop('alternate');

    expect(executed).toBe(6);
    expect(haltReason).toBeUndefined();
  }, 60_000);

  it('puts the same keyed fingerprint, never the value, on the span of each repeated call', async () => {
    await loop('yielding');

    const spans = exporter.getFinishedSpans().filter((span) => span.name === 'tool.call');
    expect(spans).toHaveLength(4);
    const fingerprints = new Set(
      spans.map((span) => span.attributes['tool.arguments.fingerprint']),
    );
    expect(fingerprints.size).toBe(1);
    const [fingerprint] = [...fingerprints];
    expect(fingerprint).toMatch(/^[0-9a-f]{16}$/);
    const bareHash = createHash('sha256')
      .update(JSON.stringify({ appId: SECRET_ARGUMENT }))
      .digest('hex')
      .slice(0, 16);
    expect(fingerprint).not.toBe(bareHash);
    expect(spans.map((span) => span.attributes['tool.loop.outcome'])).toEqual([
      'executed',
      'executed',
      'executed',
      'redirected',
    ]);
    expect(JSON.stringify(spans.map((span) => span.attributes))).not.toContain(SECRET_ARGUMENT);
  }, 60_000);
});
