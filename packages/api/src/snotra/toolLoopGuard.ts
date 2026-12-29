/**
 * Fork (snotra) tool-loop-guard: the same tool called again and again with the same arguments.
 *
 * On 29/12 the SRE agent called one Logto tool 19 times in 60 s with the same arguments, about
 * 2.5 M input tokens for a result that never changed; it saw the loop and could not leave it, and
 * the recursion limit was far away. Upstream detects no repetition.
 *
 * The guard wraps the host's tool-execution handler (`ON_TOOL_EXECUTE`), the way the calculator
 * protection and the steer interruption already do. It adds no SDK hook: a `PreToolUse` or
 * `PostToolUse` hook counts as result-altering and would switch off eager tool execution on every
 * run. The handler remembers, per agent, the consecutive calls that share one tool and one
 * argument fingerprint. Once the last `identicalResultsBeforeRedirect` of them returned the same
 * result, the latest less than `repeatWindowMilliseconds` ago, the next identical call is answered
 * without running the tool: the model reads that the result has not changed, the last result,
 * and the ways out. A poll that waits between its reads is not redirected. Past
 * `identicalCallsBeforeStop` identical calls in a row, the run halts (`tool_loop`) and
 * `appendToolLoopNotice` adds to the answer a sentence that tells the person why.
 *
 * Each call gets a `tool.call` span carrying an HMAC of its arguments under a key drawn when the
 * process starts: it tells calls apart within the process and cannot be reversed by a dictionary.
 */
import { trace } from '@opentelemetry/api';
import { GraphEvents } from '@librechat/agents';
import { logger } from '@librechat/data-schemas';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { ContentTypes, toolLoopGuardConfigSchema } from 'librechat-data-provider';
import type {
  EventHandler,
  HookRegistry,
  ToolCallRequest,
  ToolExecuteResult,
  ToolExecuteBatchRequest,
} from '@librechat/agents';
import type { TToolLoopGuardConfig } from 'librechat-data-provider';
import type { AppConfig } from '@librechat/data-schemas';

/** The halt reason a stopped run reports (`Run.getHaltReason()`). */
export const TOOL_LOOP_HALT_REASON = 'tool_loop';
/** Hex characters kept of the HMAC of the arguments: enough to tell calls apart. */
const FINGERPRINT_HEX_LENGTH = 16;
/** Bytes of the HMAC key, drawn once per process: fingerprints only compare calls of this process. */
const FINGERPRINT_KEY_BYTES = 32;
const FINGERPRINT_KEY = randomBytes(FINGERPRINT_KEY_BYTES);

type Outcome = 'executed' | 'redirected' | 'stopped';

type Row = {
  key: string;
  toolName: string;
  calls: number;
  identicalResults: number;
  lastResultHash?: string;
  lastResultAt?: number;
  lastResult: string;
};

type Decision = { outcome: Outcome; result?: ToolExecuteResult };

export type ToolLoopStop = { toolName: string; calls: number };

/** Each guarded handler and the handler it wraps. */
const guardedHandlers = new WeakMap<EventHandler, EventHandler>();

/** Runs stopped by the guard, read once by `appendToolLoopNotice`. */
const stoppedRuns = new Map<string, ToolLoopStop>();

/** Keys sorted at every level, so the same arguments give the same fingerprint. */
function stableJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(stableJson).join(',')}]`;
  }
  if (value != null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([left], [right]) => left.localeCompare(right, 'en'));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${stableJson(item)}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'undefined';
}

export function argumentsFingerprint(input: unknown): string {
  return createHmac('sha256', FINGERPRINT_KEY)
    .update(stableJson(input))
    .digest('hex')
    .slice(0, FINGERPRINT_HEX_LENGTH);
}

function resultText(result: ToolExecuteResult): string {
  const content = typeof result.content === 'string' ? result.content : stableJson(result.content);
  return result.status === 'error' ? `${content}${result.errorMessage ?? ''}` : content;
}

export function readToolLoopGuard(
  appConfig: Pick<AppConfig, 'config'> | null | undefined,
): TToolLoopGuardConfig {
  const config = appConfig?.config as { snotra?: { toolLoopGuard?: unknown } } | undefined;
  return toolLoopGuardConfigSchema.parse(config?.snotra?.toolLoopGuard ?? {});
}

function redirectText(row: Row, settings: TToolLoopGuardConfig): string {
  const lastResult =
    row.lastResult.length > settings.lastResultCharactersMax
      ? `${row.lastResult.slice(0, settings.lastResultCharactersMax)}… [cut]`
      : row.lastResult;
  return [
    `Not run: ${row.toolName} was already called ${row.identicalResults} times in a row with these same arguments, moments apart, and returned the same result each time. Calling it again right away will not change it.`,
    `Last result:\n${lastResult}`,
    'Ways out: answer the user with what you have; try another tool or other arguments; ask the user what to do; or, if you are waiting for a change, wait before checking again.',
  ].join('\n\n');
}

function findResult(results: ToolExecuteResult[], call: ToolCallRequest) {
  return results.find((item) => item.toolCallId === call.id);
}

export function guardToolLoop(params: {
  handler: EventHandler;
  hooks: HookRegistry;
  runId: string;
  settings: TToolLoopGuardConfig;
}): EventHandler {
  const { handler, hooks, runId, settings } = params;
  const rows = new Map<string, Row>();
  /** A call the SDK dispatches twice (eager, then consumed) is decided and counted once. */
  const decided = new Map<string, Decision>();
  const settled = new Set<string>();

  const decide = (agent: string, call: ToolCallRequest): Decision => {
    const known = decided.get(call.id);
    if (known != null) {
      return known;
    }
    const fingerprint = argumentsFingerprint(call.args);
    const key = `${call.name}\u0000${fingerprint}`;
    let row = rows.get(agent);
    if (row == null || row.key !== key) {
      row = { key, toolName: call.name, calls: 0, identicalResults: 0, lastResult: '' };
      rows.set(agent, row);
    }
    row.calls += 1;
    const recent =
      row.lastResultAt != null && Date.now() - row.lastResultAt < settings.repeatWindowMilliseconds;
    let outcome: Outcome = 'executed';
    if (recent && row.identicalResults >= settings.identicalResultsBeforeRedirect) {
      outcome = row.calls > settings.identicalCallsBeforeStop ? 'stopped' : 'redirected';
    }
    trace
      .getTracer('snotra.tool-loop-guard')
      .startSpan('tool.call', {
        attributes: {
          'tool.name': call.name,
          'tool.arguments.fingerprint': fingerprint,
          'tool.repeat.count': row.calls,
          'tool.loop.outcome': outcome,
        },
      })
      .end();
    let decision: Decision = { outcome };
    if (outcome === 'redirected') {
      logger.warn(
        `[tool-loop-guard] ${call.name} not run: call ${row.calls} in a row with the same arguments (fingerprint ${fingerprint}) after ${row.identicalResults} identical results. Agent "${agent}".`,
      );
      decision = {
        outcome,
        result: { toolCallId: call.id, status: 'success', content: redirectText(row, settings) },
      };
    } else if (outcome === 'stopped') {
      logger.warn(
        `[tool-loop-guard] Run stopped: ${call.name} called ${row.calls} times in a row with the same arguments (fingerprint ${fingerprint}). Agent "${agent}".`,
      );
      stoppedRuns.set(runId, { toolName: call.name, calls: row.calls });
      hooks.haltRun(runId, TOOL_LOOP_HALT_REASON, 'PreToolUse');
      decision = {
        outcome,
        result: {
          toolCallId: call.id,
          status: 'error',
          content: '',
          errorMessage: `Run stopped: ${call.name} was called ${row.calls} times in a row with the same arguments and the same result.`,
        },
      };
    }
    decided.set(call.id, decision);
    return decision;
  };

  const remember = (agent: string, call: ToolCallRequest, result: ToolExecuteResult): void => {
    if (settled.has(call.id)) {
      return;
    }
    settled.add(call.id);
    const row = rows.get(agent);
    if (row == null || row.key !== `${call.name}\u0000${argumentsFingerprint(call.args)}`) {
      return;
    }
    const text = resultText(result);
    const resultHash = createHash('sha256').update(text).digest('hex');
    row.identicalResults = resultHash === row.lastResultHash ? row.identicalResults + 1 : 1;
    row.lastResultHash = resultHash;
    row.lastResultAt = Date.now();
    row.lastResult = text;
  };

  const guarded: EventHandler = {
    handle: async (event: string, data: ToolExecuteBatchRequest, metadata, graph) => {
      /** Subagent batches keep upstream behaviour: their run is not this one. */
      if (data.executionContext != null) {
        return handler.handle(event, data, metadata, graph);
      }
      const agent = data.agentId ?? '';
      const answered = new Map<string, ToolExecuteResult>();
      for (const call of data.toolCalls) {
        const result = decide(agent, call).result;
        if (result != null) {
          answered.set(call.id, result);
        }
      }
      for (const result of answered.values()) {
        data.onResult?.(result);
      }
      const rest = data.toolCalls.filter((call) => !answered.has(call.id));
      if (rest.length === 0) {
        data.resolve(data.toolCalls.map((call) => answered.get(call.id) as ToolExecuteResult));
        return;
      }
      return handler.handle(
        event,
        {
          ...data,
          toolCalls: rest,
          resolve: (results) => {
            for (const call of rest) {
              const result = findResult(results, call);
              if (result != null) remember(agent, call, result);
            }
            if (answered.size === 0) {
              data.resolve(results);
              return;
            }
            data.resolve(
              data.toolCalls.map(
                (call) => answered.get(call.id) ?? (findResult(results, call) as ToolExecuteResult),
              ),
            );
          },
        },
        metadata,
        graph,
      );
    },
  };
  guardedHandlers.set(guarded, handler);
  return guarded;
}

/** The handler under the guard, for a test that checks what the run would have had without it. */
export function unwrapToolLoopGuard(handler: EventHandler | undefined): EventHandler | undefined {
  return handler == null ? handler : (guardedHandlers.get(handler) ?? handler);
}

/** The one call `createRun` makes: the guarded tool handler, when the run has one. */
export function withToolLoopGuard(
  handlers: Record<string, EventHandler> | undefined,
  params: {
    hooks: HookRegistry;
    runId: string;
    appConfig: Pick<AppConfig, 'config'> | null | undefined;
  },
): Record<string, EventHandler> | undefined {
  const handler = handlers?.[GraphEvents.ON_TOOL_EXECUTE];
  if (handlers == null || handler == null) {
    return handlers;
  }
  return {
    ...handlers,
    [GraphEvents.ON_TOOL_EXECUTE]: guardToolLoop({
      handler,
      hooks: params.hooks,
      runId: params.runId,
      settings: readToolLoopGuard(params.appConfig),
    }),
  };
}

/** The sentence the person reads at the end of an answer the guard stopped. */
export function toolLoopNotice(stop: ToolLoopStop): string {
  return `J'ai arrêté ce tour : l'outil « ${stop.toolName} » a été appelé ${stop.calls} fois de suite avec les mêmes arguments et rendait toujours le même résultat, sans avancer. Tu peux reformuler la demande, préciser ce que tu attends, ou me demander une autre approche.`;
}

/**
 * After a run the guard stopped, adds the notice to the answer as a text part, so the person
 * reads why the turn ended. The one call `client.js` makes after the run settles.
 */
export function appendToolLoopNotice(
  run: { id?: string; getHaltReason?: () => string | undefined } | null | undefined,
  contentParts: Array<Record<string, unknown>> | undefined,
): void {
  if (run?.id == null || contentParts == null) {
    return;
  }
  const stop = stoppedRuns.get(run.id);
  stoppedRuns.delete(run.id);
  if (stop == null || run.getHaltReason?.() !== TOOL_LOOP_HALT_REASON) {
    return;
  }
  contentParts.push({ type: ContentTypes.TEXT, [ContentTypes.TEXT]: toolLoopNotice(stop) });
}
