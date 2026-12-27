import { logger } from '@librechat/data-schemas';
import type { LiveGesturesMessage } from './liveGestures';
import {
  LIVE_GESTURES_ABORT_ATTEMPTS_MAX,
  LIVE_GESTURES_ABORT_RETRY_DELAY_MS,
  createLiveGestures,
  observeLiveGestures,
  registerRunLiveGestures,
} from './liveGestures';

const ACTOR = 'agent_acteur';
const STEP = 'step_1';
const CALL = 'call_1';
const ACT = 'act_mcp_computer';

/** The run step and argument deltas the SDK forwards for one tool call, cut where `cuts` say. */
function toolCallUpdates(
  args: string,
  cuts: number[],
  name = ACT,
  agentId = ACTOR,
  subagentRunId = 'child_1',
) {
  const bounds = [0, ...cuts, args.length];
  const deltas = bounds.slice(1).map((end, position) => ({
    phase: 'run_step_delta',
    subagentAgentId: agentId,
    subagentRunId,
    data: {
      id: STEP,
      delta: {
        type: 'tool_calls',
        tool_calls: [
          position === 0
            ? { id: CALL, name, args: args.slice(bounds[position], end), index: 0 }
            : { args: args.slice(bounds[position], end), index: 0 },
        ],
      },
    },
  }));
  return [
    {
      phase: 'run_step',
      subagentAgentId: agentId,
      subagentRunId,
      data: {
        id: STEP,
        index: 0,
        stepDetails: { type: 'tool_calls', tool_calls: [{ id: CALL, name, args: {} }] },
      },
    },
    ...deltas,
  ];
}

function recordingSender() {
  const sent: LiveGesturesMessage[] = [];
  let hold: Promise<void> | undefined;
  let release: () => void = () => undefined;
  return {
    sent,
    holdNext() {
      hold = new Promise((resolve) => (release = resolve));
    },
    release: () => release(),
    send: async (message: LiveGesturesMessage) => {
      sent.push(message);
      if (hold) {
        const waiting = hold;
        hold = undefined;
        await waiting;
      }
    },
  };
}

const gesture = (name: string) => `{"tool":"click","args":{"ref_id":"@s:e1","name":"${name}"}}`;
const ARGS = `{"gestures":[${gesture('A')},${gesture('B')}]}`;
const afterFirst = ARGS.indexOf(gesture('A')) + gesture('A').length;

describe('live gestures (fork snotra)', () => {
  it('sends the arguments read so far each time a piece closes something, under one key per call', async () => {
    const sender = recordingSender();
    const live = createLiveGestures({ agentIds: [ACTOR], toolName: ACT, send: sender.send });
    for (const update of toolCallUpdates(ARGS, [5, afterFirst - 3, afterFirst + 4]))
      live.observe(update);
    await live.idle();
    const texts = sender.sent.map((message) =>
      'arguments_text' in message ? message.arguments_text : 'abort',
    );
    expect(texts).toContain(ARGS.slice(0, afterFirst + 4));
    expect(texts[texts.length - 1]).toBe(ARGS);
    expect(new Set(sender.sent.map((message) => message.stream_key)).size).toBe(1);
  });

  it('a piece without a closing brace sends nothing', async () => {
    const sender = recordingSender();
    const live = createLiveGestures({ agentIds: [ACTOR], toolName: ACT, send: sender.send });
    for (const update of toolCallUpdates('{"gestures":[{"tool":"cli', [])) live.observe(update);
    await live.idle();
    expect(sender.sent).toEqual([]);
  });

  it('one send in flight per call, and the newest text replaces any that waited', async () => {
    const sender = recordingSender();
    const live = createLiveGestures({ agentIds: [ACTOR], toolName: ACT, send: sender.send });
    sender.holdNext();
    const updates = toolCallUpdates(ARGS, [afterFirst, afterFirst + 10, afterFirst + 30]);
    for (const update of updates) live.observe(update);
    expect(sender.sent).toHaveLength(1);
    sender.release();
    await live.idle();
    expect(sender.sent).toHaveLength(2);
    expect('arguments_text' in sender.sent[1] && sender.sent[1].arguments_text).toBe(ARGS);
  });

  it('ignores another tool and another agent', async () => {
    const sender = recordingSender();
    const live = createLiveGestures({ agentIds: [ACTOR], toolName: ACT, send: sender.send });
    for (const update of toolCallUpdates(ARGS, [afterFirst], 'desktop_click_mcp_computer'))
      live.observe(update);
    for (const update of toolCallUpdates(ARGS, [afterFirst], ACT, 'agent_autre'))
      live.observe(update);
    await live.idle();
    expect(sender.sent).toEqual([]);
  });

  it('a child that stops or fails before its call is answered aborts the call, after what was sent', async () => {
    const sender = recordingSender();
    const live = createLiveGestures({ agentIds: [ACTOR], toolName: ACT, send: sender.send });
    for (const update of toolCallUpdates(ARGS, [afterFirst])) live.observe(update);
    live.observe({ phase: 'stop', subagentAgentId: ACTOR, subagentRunId: 'child_1' });
    await live.idle();
    expect(sender.sent[sender.sent.length - 1]).toEqual({ stream_key: `${STEP}:0`, abort: true });
  });

  it('a call that ended in error, then its child stopping, still sends abort (review 27/12, I4 gap)', async () => {
    const sender = recordingSender();
    const live = createLiveGestures({ agentIds: [ACTOR], toolName: ACT, send: sender.send });
    for (const update of toolCallUpdates(ARGS, [afterFirst])) live.observe(update);
    live.observe({
      phase: 'run_step_completed',
      subagentAgentId: ACTOR,
      subagentRunId: 'child_1',
      data: { result: { tool_call: { id: CALL, output: 'Error: aborted' } } },
    });
    live.observe({ phase: 'error', subagentAgentId: ACTOR, subagentRunId: 'child_1' });
    await live.idle();
    expect(sender.sent[sender.sent.length - 1]).toEqual({ stream_key: `${STEP}:0`, abort: true });
  });

  it('a call already answered still sends abort when its child stops: the PC ignores a late abort', async () => {
    const sender = recordingSender();
    const live = createLiveGestures({ agentIds: [ACTOR], toolName: ACT, send: sender.send });
    for (const update of toolCallUpdates(ARGS, [afterFirst])) live.observe(update);
    live.observe({
      phase: 'run_step_completed',
      subagentAgentId: ACTOR,
      subagentRunId: 'child_1',
      data: { result: { tool_call: { id: CALL } } },
    });
    live.observe({ phase: 'stop', subagentAgentId: ACTOR, subagentRunId: 'child_1' });
    await live.idle();
    expect(sender.sent.filter((message) => 'abort' in message)).toHaveLength(1);
  });

  it('the sends of a lost abort are spaced by a growing delay (review 27/12, m2)', async () => {
    const at: number[] = [];
    const retryDelayMs = 40;
    const live = createLiveGestures({
      agentIds: [ACTOR],
      toolName: ACT,
      abortRetryDelayMs: retryDelayMs,
      send: async (message) => {
        if (!('abort' in message)) return;
        at.push(Date.now());
        throw new Error('relais injoignable');
      },
    });
    jest.spyOn(logger, 'error').mockImplementation(() => logger);
    for (const update of toolCallUpdates(ARGS, [afterFirst])) live.observe(update);
    live.observe({ phase: 'stop', subagentAgentId: ACTOR, subagentRunId: 'child_1' });
    await live.idle();
    expect(at).toHaveLength(LIVE_GESTURES_ABORT_ATTEMPTS_MAX);
    expect(at[1] - at[0]).toBeGreaterThanOrEqual(retryDelayMs - 5);
    expect(at[2] - at[1]).toBeGreaterThanOrEqual(2 * retryDelayMs - 5);
    jest.restoreAllMocks();
  });

  it('a step the SDK closes before its call is answered aborts the call', async () => {
    const sender = recordingSender();
    const live = createLiveGestures({ agentIds: [ACTOR], toolName: ACT, send: sender.send });
    for (const update of toolCallUpdates(ARGS, [afterFirst])) live.observe(update);
    live.observe({
      phase: 'run_step_closed',
      subagentAgentId: ACTOR,
      subagentRunId: 'child_1',
      data: { id: STEP },
    });
    await live.idle();
    expect(sender.sent[sender.sent.length - 1]).toEqual({ stream_key: `${STEP}:0`, abort: true });
  });

  it('a failed send is logged and never throws into the run', async () => {
    const live = createLiveGestures({
      agentIds: [ACTOR],
      toolName: ACT,
      send: async () => {
        throw new Error('relais injoignable');
      },
    });
    expect(() => {
      for (const update of toolCallUpdates(ARGS, [afterFirst])) live.observe(update);
    }).not.toThrow();
    await expect(live.idle()).resolves.toBeUndefined();
  });

  it('a text that waited is never sent once its call is answered (review 27/12, B1)', async () => {
    const sender = recordingSender();
    const live = createLiveGestures({ agentIds: [ACTOR], toolName: ACT, send: sender.send });
    sender.holdNext();
    for (const update of toolCallUpdates(ARGS, [afterFirst, afterFirst + 10])) live.observe(update);
    expect(sender.sent).toHaveLength(1);
    live.observe({
      phase: 'run_step_completed',
      subagentAgentId: ACTOR,
      subagentRunId: 'child_1',
      data: { result: { tool_call: { id: CALL } } },
    });
    sender.release();
    await live.idle();
    expect(sender.sent).toHaveLength(1);
  });

  it('a lost abort is tried again a bounded number of times, then reported as an error (review 27/12, I3)', async () => {
    const errorSpy = jest.spyOn(logger, 'error').mockImplementation(() => logger);
    const aborts: LiveGesturesMessage[] = [];
    const live = createLiveGestures({
      agentIds: [ACTOR],
      toolName: ACT,
      send: async (message) => {
        if ('abort' in message) {
          aborts.push(message);
          throw new Error('relais injoignable');
        }
      },
    });
    for (const update of toolCallUpdates(ARGS, [afterFirst])) live.observe(update);
    live.observe({ phase: 'stop', subagentAgentId: ACTOR, subagentRunId: 'child_1' });
    await live.idle();
    expect(aborts).toHaveLength(LIVE_GESTURES_ABORT_ATTEMPTS_MAX);
    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining('abort lost'),
      expect.objectContaining({ key: `${STEP}:0`, attempts: LIVE_GESTURES_ABORT_ATTEMPTS_MAX }),
    );
    errorSpy.mockRestore();
  });

  it('an abort that succeeds on a later attempt stops there', async () => {
    let failures = 1;
    const aborts: LiveGesturesMessage[] = [];
    const live = createLiveGestures({
      agentIds: [ACTOR],
      toolName: ACT,
      send: async (message) => {
        if (!('abort' in message)) return;
        aborts.push(message);
        if (failures-- > 0) throw new Error('relais injoignable');
      },
    });
    for (const update of toolCallUpdates(ARGS, [afterFirst])) live.observe(update);
    live.observe({ phase: 'error', subagentAgentId: ACTOR, subagentRunId: 'child_1' });
    await live.idle();
    expect(aborts).toHaveLength(2);
  });

  describe('run registration', () => {
    const fetchMock = jest.fn();
    const realFetch = global.fetch;
    beforeEach(() => {
      fetchMock.mockReset();
      fetchMock.mockResolvedValue({
        ok: true,
        text: async () => JSON.stringify({ jsonrpc: '2.0', id: 'x', result: { content: [] } }),
      });
      global.fetch = fetchMock as unknown as typeof fetch;
      process.env.LIVE_GESTURES_SPEC_TOKEN = 'jeton-de-la-spec';
    });
    afterEach(() => {
      global.fetch = realFetch;
      delete process.env.LIVE_GESTURES_SPEC_TOKEN;
    });
    const mcpConfig = {
      computer: {
        type: 'streamable-http',
        url: 'https://relais.example.test/mcp',
        headers: {
          Authorization: 'Bearer ${LIVE_GESTURES_SPEC_TOKEN}',
          'x-librechat-user-id': '{{LIBRECHAT_USER_ID}}',
        },
      },
    };
    const config = { agentIds: [ACTOR], mcpServer: 'computer', requestTimeoutMs: 5000 };

    it('sends act_stream to the MCP server of the yaml, with its headers resolved for the person', async () => {
      expect(
        registerRunLiveGestures({
          runId: 'run_1',
          config,
          mcpConfig,
          user: { id: 'user_yvonnick' },
        }),
      ).toBe(true);
      for (const update of toolCallUpdates(ARGS, [afterFirst]))
        observeLiveGestures('run_1', update);
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(fetchMock).toHaveBeenCalled();
      const [url, init] = fetchMock.mock.calls[0];
      expect(url).toBe('https://relais.example.test/mcp');
      expect(init.headers.Authorization).toBe('Bearer jeton-de-la-spec');
      expect(init.headers['x-librechat-user-id']).toBe('user_yvonnick');
      const body = JSON.parse(init.body);
      expect(body.method).toBe('tools/call');
      expect(body.params.name).toBe('act_stream');
      expect(body.params.arguments.stream_key).toBe(`${STEP}:0`);
    });

    const rpc = (body: unknown) => ({
      ok: true,
      status: 200,
      text: async () => JSON.stringify(body),
    });
    const sse = (body: unknown) => ({
      ok: true,
      status: 200,
      text: async () => `event: message\ndata: ${JSON.stringify(body)}\n\n`,
    });
    const abortCalls = () =>
      fetchMock.mock.calls.filter(
        ([, init]) => JSON.parse(init.body).params.arguments.abort === true,
      );
    const stopChild = (runId: string) => {
      for (const update of toolCallUpdates(ARGS, [afterFirst])) observeLiveGestures(runId, update);
      observeLiveGestures(runId, {
        phase: 'error',
        subagentAgentId: ACTOR,
        subagentRunId: 'child_1',
      });
    };
    // Long enough for the growing waits of a lost abort (100 then 200 ms).
    const settle = () =>
      new Promise((resolve) => setTimeout(resolve, 30 + 3 * LIVE_GESTURES_ABORT_RETRY_DELAY_MS));

    it('a JSON-RPC error under HTTP 200 is an error, never a success: the abort is tried again (review 27/12, I3)', async () => {
      const errorSpy = jest.spyOn(logger, 'error').mockImplementation(() => logger);
      fetchMock.mockResolvedValue(
        rpc({ jsonrpc: '2.0', id: 'x', error: { code: -32000, message: 'refusé' } }),
      );
      registerRunLiveGestures({
        runId: 'run_rpc',
        config,
        mcpConfig,
        user: { id: 'user_yvonnick' },
      });
      stopChild('run_rpc');
      await settle();
      expect(abortCalls()).toHaveLength(LIVE_GESTURES_ABORT_ATTEMPTS_MAX);
      expect(errorSpy).toHaveBeenCalled();
      errorSpy.mockRestore();
    });

    it('a tool result marked isError, in a JSON or an event-stream body, is an error too', async () => {
      const errorSpy = jest.spyOn(logger, 'error').mockImplementation(() => logger);
      fetchMock.mockResolvedValue(
        sse({ jsonrpc: '2.0', id: 'x', result: { isError: true, content: [] } }),
      );
      registerRunLiveGestures({
        runId: 'run_sse',
        config,
        mcpConfig,
        user: { id: 'user_yvonnick' },
      });
      stopChild('run_sse');
      await settle();
      expect(abortCalls()).toHaveLength(LIVE_GESTURES_ABORT_ATTEMPTS_MAX);
      errorSpy.mockRestore();
    });

    it('an answered abort, in an event-stream body, is sent once', async () => {
      fetchMock.mockResolvedValue(
        sse({
          jsonrpc: '2.0',
          id: 'x',
          result: { isError: false, content: [{ type: 'text', text: 'arrêt reçu' }] },
        }),
      );
      registerRunLiveGestures({
        runId: 'run_ok',
        config,
        mcpConfig,
        user: { id: 'user_yvonnick' },
      });
      stopChild('run_ok');
      await settle();
      expect(abortCalls()).toHaveLength(1);
    });

    it('a background Actor cancelled from the panel aborts its call on the PC (review 27/12, I4)', async () => {
      fetchMock.mockResolvedValue(rpc({ jsonrpc: '2.0', id: 'x', result: { content: [] } }));
      registerRunLiveGestures({
        runId: 'run_fg',
        config,
        mcpConfig,
        user: { id: 'user_yvonnick' },
      });
      for (const update of toolCallUpdates(ARGS, [afterFirst]))
        observeLiveGestures('run_fg', update);
      // The event the SDK sends when the panel cancels the background thread: the detached child's
      // signal aborts, its steps close as cancelled and it reports phase `error` through
      // `reportProgress` (SubagentExecutor: detachedHandlers forward ON_SUBAGENT_UPDATE).
      observeLiveGestures('run_fg', {
        phase: 'error',
        subagentAgentId: ACTOR,
        subagentRunId: 'child_1',
        data: { message: 'Aborted' },
      });
      await settle();
      expect(abortCalls()).toHaveLength(1);
      expect(JSON.parse(abortCalls()[0][1].body).params.arguments).toEqual({
        stream_key: `${STEP}:0`,
        abort: true,
      });
    });

    it('registers nothing without config, without the named server, or without a person', () => {
      expect(
        registerRunLiveGestures({
          runId: 'run_2',
          config: undefined,
          mcpConfig,
          user: { id: 'u' },
        }),
      ).toBe(false);
      expect(
        registerRunLiveGestures({
          runId: 'run_3',
          config: { ...config, mcpServer: 'absent' },
          mcpConfig,
          user: { id: 'u' },
        }),
      ).toBe(false);
      expect(registerRunLiveGestures({ runId: 'run_4', config, mcpConfig, user: undefined })).toBe(
        false,
      );
      for (const update of toolCallUpdates(ARGS, [afterFirst]))
        observeLiveGestures('run_2', update);
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });
});
