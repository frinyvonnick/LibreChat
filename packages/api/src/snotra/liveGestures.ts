/**
 * Fork (snotra) live-gestures: each gesture of an Actor's `act` call starts on the PC as soon as
 * the model has finished writing it, while it still writes the next ones (Snotra,
 * `docs/ideas/gestes-en-direct.md`).
 *
 * LibreChat runs a tool only once its arguments are whole. The SDK already forwards every argument
 * delta of a child, foreground or background, as an `ON_SUBAGENT_UPDATE` with phase
 * `run_step_delta` (the path `liveFileWrite` reads). This module folds the deltas of the `act` call
 * of the agents named in `snotra.liveGestures`, and each time a piece closes a brace, sends the
 * arguments read so far to the `act_stream` tool of the same MCP server, under one key per call.
 * The PC reads the gestures already closed and plays them one at a time, in order, through all its
 * guards. It never reads the JSON here: the PC is the one reader of a gesture list.
 *
 * The real `act` call stays the authority: the PC takes up the stream whose gestures are the start
 * of the real list and never replays one. A call cut before it is answered (its child stopped or
 * failed, or its step closed) sends `abort`, so no gesture starts after it. One send per call is in
 * flight at a time; the newest text replaces any that waited, and a text never leaves once its call
 * is answered. A send fails on a transport error, a non-2xx status, a JSON-RPC error or a tool
 * result marked `isError`, even under HTTP 200. A failed text is logged; a failed abort is tried
 * again a bounded number of times, then logged as an error. Nothing here ever fails the run.
 */
import { logger } from '@librechat/data-schemas';
import { Constants } from 'librechat-data-provider';
import type { TLiveGesturesConfig } from 'librechat-data-provider';
import { processMCPEnv } from '~/utils/env';

/** The tool whose arguments stream, before the MCP server suffix LibreChat adds. */
const STREAMED_TOOL_NAME = 'act';
/** The tool of the same server that receives the arguments read so far. */
const STREAM_TOOL_NAME = 'act_stream';
/** A run or a call unused this long is forgotten: the SDK ends a child at 30 minutes. */
export const LIVE_GESTURES_IDLE_TTL_MS: number = 35 * 60 * 1000;
/** Sends of one abort before it is reported lost: the PC may then play the rest of a cut call. */
export const LIVE_GESTURES_ABORT_ATTEMPTS_MAX = 3;
/** Wait before the n-th new send of a lost abort: n times this, so a relay restarting gets time. */
export const LIVE_GESTURES_ABORT_RETRY_DELAY_MS = 100;

export type LiveGesturesMessage =
  | { stream_key: string; arguments_text: string }
  | { stream_key: string; abort: true };

export type LiveGesturesSend = (message: LiveGesturesMessage) => Promise<void>;

/** The part of an `ON_SUBAGENT_UPDATE` envelope this module reads. */
export type LiveGesturesUpdate = {
  phase?: string;
  data?: unknown;
  subagentAgentId?: string;
  memberAgentId?: string;
  subagentRunId?: string;
};

type ToolCallDelta = { id?: string; name?: string; args?: unknown; index?: number };

type CallState = {
  key: string;
  name?: string;
  toolCallId?: string;
  agentId?: string;
  subagentRunId?: string;
  args: string;
  /** The text to send once the send in flight ends. */
  waiting?: LiveGesturesMessage;
  abortAttempts: number;
  inFlight: boolean;
  answered: boolean;
  aborted: boolean;
  lastUsed: number;
};

export interface LiveGestures {
  observe(update: LiveGesturesUpdate): void;
  /** Resolves once no send is in flight or waiting (tests). */
  idle(): Promise<void>;
}

export function createLiveGestures(options: {
  agentIds: readonly string[];
  /** The `act` tool as the model sees it, with its MCP server suffix. */
  toolName: string;
  send: LiveGesturesSend;
  /** Base of the growing wait between the sends of a lost abort. */
  abortRetryDelayMs?: number;
}): LiveGestures {
  const abortRetryDelayMs = options.abortRetryDelayMs ?? LIVE_GESTURES_ABORT_RETRY_DELAY_MS;
  const agents = new Set(options.agentIds);
  const calls = new Map<string, CallState>();
  const keysById = new Map<string, string>();
  let pending = 0;
  let wakeIdle: (() => void)[] = [];

  function settleIdle(): void {
    if (pending > 0) return;
    const woken = wakeIdle;
    wakeIdle = [];
    woken.forEach((wake) => wake());
  }

  function deliver(state: CallState, message: LiveGesturesMessage): void {
    // The real call has answered: the PC has its list, a late text could only replay it.
    if (state.answered && !('abort' in message)) return;
    if (state.inFlight) {
      // An abort is never replaced by a text; a newer text replaces an older one.
      if (state.waiting == null || !('abort' in state.waiting)) state.waiting = message;
      return;
    }
    state.inFlight = true;
    pending += 1;
    const isAbort = 'abort' in message;
    if (isAbort) state.abortAttempts += 1;
    let retry = false;
    void options
      .send(message)
      .catch((error: unknown) => {
        const reason = (error as Error)?.message;
        if (!isAbort) {
          logger.warn('[snotra:liveGestures] act_stream failed', {
            key: state.key,
            message: reason,
          });
        } else if (state.abortAttempts < LIVE_GESTURES_ABORT_ATTEMPTS_MAX) {
          retry = true;
        } else {
          logger.error(
            '[snotra:liveGestures] act_stream abort lost: the PC may play the rest of the call',
            {
              key: state.key,
              attempts: state.abortAttempts,
              message: reason,
            },
          );
        }
      })
      .finally(() => {
        state.inFlight = false;
        if (retry) {
          // Still pending while it waits: `idle()` resolves only once the abort is settled.
          setTimeout(() => {
            pending -= 1;
            deliver(state, message);
            settleIdle();
          }, abortRetryDelayMs * state.abortAttempts);
          return;
        }
        pending -= 1;
        const next = state.waiting;
        state.waiting = undefined;
        if (next != null) deliver(state, next);
        settleIdle();
      });
  }

  /**
   * Sent even once the call has answered: a completion in error (the Stop gives one) also marks it
   * answered, and the PC ignores an abort that comes after the answer (review 27/12, I4 gap).
   */
  function abort(state: CallState): void {
    if (state.aborted || state.args === '') return;
    state.aborted = true;
    deliver(state, { stream_key: state.key, abort: true });
  }

  function dropIdle(now: number): void {
    for (const [key, state] of calls) {
      if (now - state.lastUsed > LIVE_GESTURES_IDLE_TTL_MS) {
        calls.delete(key);
        if (state.toolCallId != null) keysById.delete(state.toolCallId);
      }
    }
  }

  function follow(key: string, delta: ToolCallDelta, update: LiveGesturesUpdate, now: number) {
    let state = calls.get(key);
    if (state == null) {
      state = {
        key,
        args: '',
        inFlight: false,
        answered: false,
        aborted: false,
        abortAttempts: 0,
        lastUsed: now,
      };
      calls.set(key, state);
    }
    state.lastUsed = now;
    if (typeof delta.name === 'string' && delta.name !== '') state.name = delta.name;
    if (typeof delta.id === 'string' && delta.id !== '') {
      state.toolCallId = delta.id;
      keysById.set(delta.id, key);
    }
    const agentId = update.memberAgentId ?? update.subagentAgentId;
    if (agentId != null) state.agentId = agentId;
    if (update.subagentRunId != null) state.subagentRunId = update.subagentRunId;
    return state;
  }

  const isFollowed = (state: CallState) =>
    state.name === options.toolName && state.agentId != null && agents.has(state.agentId);

  function observeEnding(update: LiveGesturesUpdate): void {
    const data = update.data as
      | { id?: unknown; result?: { tool_call?: { id?: unknown } } }
      | undefined;
    if (update.phase === 'stop' || update.phase === 'error') {
      for (const state of calls.values())
        if (state.subagentRunId === update.subagentRunId && isFollowed(state)) abort(state);
      return;
    }
    if (update.phase === 'run_step_completed') {
      const toolCallId = data?.result?.tool_call?.id;
      const key = typeof toolCallId === 'string' ? keysById.get(toolCallId) : undefined;
      const state = key == null ? undefined : calls.get(key);
      if (state != null) state.answered = true;
      return;
    }
    if (update.phase === 'run_step_closed' && typeof data?.id === 'string') {
      for (const state of calls.values())
        if (state.key.startsWith(`${data.id}:`) && isFollowed(state)) abort(state);
    }
  }

  return {
    observe(update) {
      const agentId = update.memberAgentId ?? update.subagentAgentId;
      if (agentId != null && !agents.has(agentId)) return;
      const now = Date.now();
      dropIdle(now);
      observeEnding(update);
      const data = update.data as
        | {
            id?: string;
            stepDetails?: { tool_calls?: ToolCallDelta[] };
            delta?: { tool_calls?: ToolCallDelta[] };
          }
        | undefined;
      if (data == null || typeof data.id !== 'string') return;
      if (update.phase === 'run_step') {
        data.stepDetails?.tool_calls?.forEach((toolCall, position) => {
          follow(`${data.id}:${toolCall.index ?? position}`, toolCall, update, now);
        });
        return;
      }
      if (update.phase !== 'run_step_delta') return;
      for (const [position, delta] of (data.delta?.tool_calls ?? []).entries()) {
        const state = follow(`${data.id}:${delta.index ?? position}`, delta, update, now);
        if (typeof delta.args !== 'string' || !isFollowed(state) || state.aborted || state.answered)
          continue;
        state.args += delta.args;
        if (delta.args.includes('}'))
          deliver(state, { stream_key: state.key, arguments_text: state.args });
      }
    },
    idle() {
      if (pending === 0) return Promise.resolve();
      return new Promise((resolve) => wakeIdle.push(resolve));
    },
  };
}

/**
 * Throws unless the body (JSON, or an event stream of `data:` lines) holds a JSON-RPC result that
 * is not marked `isError`: a refusal under HTTP 200 is a failure, never a success.
 */
export function assertToolCallSucceeded(body: string): void {
  const candidates = body.trimStart().startsWith('{')
    ? [body]
    : body
        .split(/\r?\n/)
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice('data:'.length));
  for (const candidate of candidates) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(candidate);
    } catch {
      continue;
    }
    if (parsed == null || typeof parsed !== 'object') continue;
    const reply = parsed as { error?: { code?: unknown }; result?: { isError?: unknown } };
    if (reply.error != null)
      throw new Error(`act_stream JSON-RPC error ${String(reply.error.code)}`);
    if (reply.result != null) {
      if (reply.result.isError === true) throw new Error('act_stream result marked isError');
      return;
    }
  }
  throw new Error('act_stream answered without a JSON-RPC result');
}

type Registered = { live: LiveGestures; lastUsed: number };
const runs = new Map<string, Registered>();

function dropIdleRuns(now: number): void {
  for (const [runId, registered] of runs)
    if (now - registered.lastUsed > LIVE_GESTURES_IDLE_TTL_MS) runs.delete(runId);
}

/**
 * Gives a run its live gestures when `snotra.liveGestures` names its agents: the sends go to the
 * MCP server the config names, with the URL and headers that server has for this person.
 */
export function registerRunLiveGestures(input: {
  runId: string | undefined;
  config: TLiveGesturesConfig | undefined;
  mcpConfig: Record<string, unknown> | undefined;
  user: { id?: string } | undefined;
}): boolean {
  const { runId, config, mcpConfig, user } = input;
  if (config == null || runId == null) return false;
  const serverConfig = mcpConfig?.[config.mcpServer] as { url?: unknown } | undefined;
  if (serverConfig == null || typeof serverConfig.url !== 'string' || user?.id == null) {
    logger.debug('[snotra:liveGestures] run not streamed', { runId, mcpServer: config.mcpServer });
    return false;
  }
  const resolved = processMCPEnv({
    options: serverConfig as Parameters<typeof processMCPEnv>[0]['options'],
    user,
  }) as { url?: string; headers?: Record<string, string> };
  if (typeof resolved.url !== 'string') return false;
  const url = resolved.url;
  const headers = resolved.headers ?? {};
  let sequence = 0;
  const send: LiveGesturesSend = async (message) => {
    sequence += 1;
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        ...headers,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: `act-stream-${sequence}`,
        method: 'tools/call',
        params: { name: STREAM_TOOL_NAME, arguments: message },
      }),
      signal: AbortSignal.timeout(config.requestTimeoutMs),
    });
    const body = await response.text();
    if (!response.ok) throw new Error(`act_stream answered ${response.status}`);
    assertToolCallSucceeded(body);
  };
  const now = Date.now();
  dropIdleRuns(now);
  runs.set(runId, {
    live: createLiveGestures({
      agentIds: config.agentIds,
      toolName: `${STREAMED_TOOL_NAME}${Constants.mcp_delimiter}${config.mcpServer}`,
      send,
    }),
    lastUsed: now,
  });
  return true;
}

/** Feeds one child update of a run to its live gestures, if it has them. Never throws. */
export function observeLiveGestures(runId: string | undefined, update: LiveGesturesUpdate): void {
  if (runId == null) return;
  const registered = runs.get(runId);
  if (registered == null) return;
  registered.lastUsed = Date.now();
  try {
    registered.live.observe(update);
  } catch (error) {
    logger.warn('[snotra:liveGestures] update ignored', { message: (error as Error)?.message });
  }
}
