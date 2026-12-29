/**
 * Fork (snotra) tool-loop-guard: the same tool called again and again with the same arguments.
 *
 * On 29/12 the SRE agent called one Logto tool 19 times in 60 s with the same arguments, about
 * 2.5 M input tokens for a result that never changed; it saw the loop and could not leave it, and
 * the recursion limit was far away. Upstream detects no repetition.
 *
 * Two run hooks, registered by `createRun`. `PostToolUse` remembers, per agent, the result of the
 * consecutive calls sharing one tool and one argument fingerprint. Once the last
 * `identicalResultsBeforeRedirect` of them returned the same result, `PreToolUse` denies the next
 * identical call: the SDK hands the model a tool result saying so, with the last result and the
 * ways out, and the tool does not run. Past `identicalCallsBeforeStop` identical calls in a row,
 * the denial also halts the run (`preventContinuation`). A call with another tool or other
 * arguments starts the count again.
 *
 * Each call gets a `tool.call` span carrying a fingerprint of its arguments (a hash, never a
 * value), its place in the row, and what the guard did, so a repetition can be proved from traces.
 */
import { createHash } from 'node:crypto';
import { trace } from '@opentelemetry/api';
import { logger } from '@librechat/data-schemas';
import { toolLoopGuardConfigSchema } from 'librechat-data-provider';
import type { HookCallback, HookRegistry } from '@librechat/agents';
import type { TToolLoopGuardConfig } from 'librechat-data-provider';
import type { AppConfig } from '@librechat/data-schemas';
import type { Span } from '@opentelemetry/api';

/** The halt reason a stopped run reports (`Run.getHaltReason()`). */
export const TOOL_LOOP_HALT_REASON = 'tool_loop';
/** Hex characters kept of the SHA-256 of the arguments: enough to tell calls apart. */
const FINGERPRINT_HEX_LENGTH = 16;

type Outcome = 'executed' | 'redirected' | 'stopped';

type Row = {
  key: string;
  calls: number;
  identicalResults: number;
  lastResultHash?: string;
  lastResult: string;
};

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

function hash(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

export function argumentsFingerprint(input: unknown): string {
  return hash(stableJson(input)).slice(0, FINGERPRINT_HEX_LENGTH);
}

function resultText(output: unknown): string {
  return typeof output === 'string' ? output : stableJson(output);
}

export function readToolLoopGuard(
  appConfig: Pick<AppConfig, 'config'> | null | undefined,
): TToolLoopGuardConfig {
  const config = appConfig?.config as { snotra?: { toolLoopGuard?: unknown } } | undefined;
  return toolLoopGuardConfigSchema.parse(config?.snotra?.toolLoopGuard ?? {});
}

export function createToolLoopGuard(settings: TToolLoopGuardConfig): {
  before: HookCallback<'PreToolUse'>;
  after: HookCallback<'PostToolUse'>;
  failed: HookCallback<'PostToolUseFailure'>;
} {
  const rows = new Map<string, Row>();
  const spans = new Map<string, Span>();

  const agentOf = (input: { executingAgentId?: string; agentId?: string }): string =>
    input.executingAgentId ?? input.agentId ?? '';

  const settle = (agent: string, key: string, toolUseId: string, result: string): void => {
    spans.get(toolUseId)?.end();
    spans.delete(toolUseId);
    const row = rows.get(agent);
    if (row == null || row.key !== key) {
      return;
    }
    const resultHash = hash(result);
    row.identicalResults = resultHash === row.lastResultHash ? row.identicalResults + 1 : 1;
    row.lastResultHash = resultHash;
    row.lastResult = result;
  };

  const before: HookCallback<'PreToolUse'> = async (input) => {
    const agent = agentOf(input);
    const fingerprint = argumentsFingerprint(input.toolInput);
    const key = `${input.toolName}\u0000${fingerprint}`;
    let row = rows.get(agent);
    if (row == null || row.key !== key) {
      row = { key, calls: 0, identicalResults: 0, lastResult: '' };
      rows.set(agent, row);
    }
    row.calls += 1;

    const repeated = row.identicalResults >= settings.identicalResultsBeforeRedirect;
    let outcome: Outcome = 'executed';
    if (repeated) {
      outcome = row.calls > settings.identicalCallsBeforeStop ? 'stopped' : 'redirected';
    }
    const span = trace.getTracer('snotra.tool-loop-guard').startSpan('tool.call', {
      attributes: {
        'tool.name': input.toolName,
        'tool.arguments.fingerprint': fingerprint,
        'tool.repeat.count': row.calls,
        'tool.loop.outcome': outcome,
      },
    });
    if (outcome === 'executed') {
      spans.set(input.toolUseId, span);
      return {};
    }
    span.end();

    const lastResult =
      row.lastResult.length > settings.lastResultCharactersMax
        ? `${row.lastResult.slice(0, settings.lastResultCharactersMax)}… [cut]`
        : row.lastResult;
    if (outcome === 'stopped') {
      const reason = `Run stopped: ${input.toolName} was called ${row.calls} times in a row with the same arguments (fingerprint ${fingerprint}), and its last ${row.identicalResults} results were identical. The turn ends here so the loop does not go on.`;
      logger.warn(`[tool-loop-guard] ${reason} Agent "${agent}".`);
      return {
        decision: 'deny',
        reason,
        preventContinuation: true,
        stopReason: TOOL_LOOP_HALT_REASON,
      };
    }
    logger.warn(
      `[tool-loop-guard] ${input.toolName} not run: call ${row.calls} in a row with the same arguments (fingerprint ${fingerprint}) after ${row.identicalResults} identical results. Agent "${agent}".`,
    );
    return {
      decision: 'deny',
      reason: [
        `Not run: ${input.toolName} was already called ${row.identicalResults} times in a row with these same arguments and returned the same result each time. Calling it again will not change it.`,
        `Last result:\n${lastResult}`,
        'Ways out: answer the user with what you have; try another tool or other arguments; or ask the user what to do.',
      ].join('\n\n'),
    };
  };

  const after: HookCallback<'PostToolUse'> = async (input) => {
    const key = `${input.toolName}\u0000${argumentsFingerprint(input.toolInput)}`;
    settle(agentOf(input), key, input.toolUseId, resultText(input.toolOutput));
    return {};
  };

  const failed: HookCallback<'PostToolUseFailure'> = async (input) => {
    const key = `${input.toolName}\u0000${argumentsFingerprint(input.toolInput)}`;
    settle(agentOf(input), key, input.toolUseId, input.error);
    return {};
  };

  return { before, after, failed };
}

/** The one call `createRun` makes: the guard's hooks on the run's registry. */
export function registerToolLoopGuard(
  hooks: HookRegistry,
  appConfig: Pick<AppConfig, 'config'> | null | undefined,
): void {
  const guard = createToolLoopGuard(readToolLoopGuard(appConfig));
  hooks.register('PreToolUse', { hooks: [guard.before], internal: true });
  hooks.register('PostToolUse', { hooks: [guard.after], internal: true });
  hooks.register('PostToolUseFailure', { hooks: [guard.failed], internal: true });
}
