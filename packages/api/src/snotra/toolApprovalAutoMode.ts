/**
 * Fork (snotra) tool-approval-auto-mode: the SDK's `humanInTheLoop.arbiter` (fork of
 * `@librechat/agents`, `src/snotra/toolApprovalArbiter.ts`) asks a judge about each call the
 * approval hooks put under a card, before a person sees it. The judge is a module named in
 * `snotra.toolApprovalAutoMode` of librechat.yaml, loaded once at startup like the approval hooks
 * (`hookLoader.ts`); its code lives in Snotra (`librechat/auto-mode/judge.mjs`).
 *
 * The judge sees what the person typed this turn (`userMessages`), the call split into tool and
 * server, and who asked for the card; never the agent's text nor tool results. Its verdict
 * becomes `allow`, or a card headed « Pourquoi cette carte : » with its reason and rule. A judge
 * that did not load leaves no arbiter, so the cards stay as they are; a judge that throws or
 * answers outside its contract keeps the card. The `humanOnly` patterns always keep a card: a
 * hook asks for them with `requiresHuman`, and the SDK then never asks the arbiter.
 *
 * One span `librechat.approval.judge` per decision: verdict, stage, rule, duration, where the card
 * came from, the tool and the person's Logto `sub`. Never the arguments nor the judge's reason, a
 * text written by a model that read possibly crafted arguments.
 *
 * Answers to `ask_user_question` and the person's earlier turns are not passed yet: a resumed turn
 * with nothing typed reaches the judge empty, and the judge keeps the card (R06).
 */
import path from 'node:path';
import { existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { trace } from '@opentelemetry/api';
import { logger } from '@librechat/data-schemas';
import {
  splitMCPToolKey,
  TOOL_APPROVAL_AUTO_MODE_DEFAULT_ARBITER_TIMEOUT_MS,
} from 'librechat-data-provider';
import type { HookCallback, PreToolUseHookOutput } from '@librechat/agents';
import type { MCPToolAlias } from '~/tools/classification';
import { matchesToolApprovalPatterns } from '~/agents/hitl/policy';
import { getEquivalentToolNames } from '~/agents/hitl/allow';
import { resolveLogtoSubject } from './toolSearchTelemetry';

export const APPROVAL_JUDGE_SPAN = 'librechat.approval.judge';
const CARD_HEADER = 'Pourquoi cette carte : ';
const HUMAN_ONLY_REASON = 'Cette action demande toujours une personne.';
const JUDGE_FAILURE_REASON = 'Le mode auto est en panne.';
const JUDGE_VERDICTS = new Set([
  'allow',
  'ask',
  'human_only',
  'unreadable_request',
  'judge_unavailable',
]);
const ALLOW_KEYS = new Set(['verdict', 'stage', 'judgeMs', 'stageMs']);
/** A rule the judge cites (`R01`…): anything else is outside its contract and keeps the card. */
const RULE_PATTERN = /^R\d{2}$/;

/** `snotra.toolApprovalAutoMode` of librechat.yaml (`toolApprovalAutoModeSchema`, defaults optional). */
export interface ToolApprovalAutoModeConfig {
  enabled?: boolean;
  module?: string;
  options?: Record<string, unknown>;
  humanOnly?: string[];
  arbiterTimeoutMs?: number;
}

export interface AutoModeJudgeInput {
  surface: 'librechat';
  agentName?: string;
  userMessages: string[];
  answers: Array<{ question?: string; answer: string }>;
  earlierUserMessages: string[];
  call: { name: string; server: string | null; arguments: Record<string, unknown> };
  askedBy: Array<{ source: 'policy' | 'hook'; reason?: string }>;
  requiresHuman: false;
}

export interface AutoModeJudgeVerdict {
  verdict: 'allow' | 'ask' | 'human_only' | 'unreadable_request' | 'judge_unavailable';
  rule?: string;
  reason?: string;
  stage?: number;
  judgeMs?: number;
}

export type AutoModeJudge = (
  input: AutoModeJudgeInput,
  options: { signal: AbortSignal },
) => Promise<AutoModeJudgeVerdict>;

/** The default export of a judge module: its builder, given the yaml `options`. */
export type AutoModeJudgeModule = (options?: Record<string, unknown>) => AutoModeJudge;

/** What the SDK hands the arbiter; mirrors `ToolApprovalArbiterRequest` of the SDK fork. */
export interface ToolApprovalArbiterRequest {
  toolName: string;
  toolUseId: string;
  toolInput: Record<string, unknown>;
  reason?: string;
  askedBy: Array<{ reason?: string; pattern?: string }>;
  runId: string;
  threadId?: string;
  agentId?: string;
}

export interface ToolApprovalArbiterVerdict {
  decision: 'allow' | 'ask';
  reason?: string;
}

export type ToolApprovalArbiter = (
  request: ToolApprovalArbiterRequest,
  options: { signal: AbortSignal },
) => Promise<ToolApprovalArbiterVerdict>;

/** Per-run context of the arbiter. */
export interface ToolApprovalAutoModeContext {
  userMessages: readonly string[];
  agentName?: string;
  user?: unknown;
}

/** What `buildHITLRunWiring` needs to turn the auto mode on for one run. */
export interface ToolApprovalAutoModeWiring {
  arbiter: ToolApprovalArbiter;
  arbiterTimeoutMs: number;
  humanOnly: readonly string[];
}

export interface LoadToolApprovalAutoModeOptions {
  basePath?: string;
  importModule?: (specifier: string) => Promise<unknown>;
}

let loadedJudge: AutoModeJudge | undefined;

function resolveModuleSpecifier(spec: string, basePath: string): string {
  if (path.isAbsolute(spec)) return pathToFileURL(spec).href;
  if (spec.startsWith('.')) return pathToFileURL(path.resolve(basePath, spec)).href;
  const candidate = path.resolve(basePath, spec);
  return !spec.startsWith('@') && existsSync(candidate) ? pathToFileURL(candidate).href : spec;
}

/**
 * Loads the judge module once at startup. Any failure leaves no judge: the auto mode stays off
 * and every card shows as before, which is the safe side for a judge that only loosens.
 */
export async function loadToolApprovalAutoMode(
  config: ToolApprovalAutoModeConfig | undefined,
  options: LoadToolApprovalAutoModeOptions = {},
): Promise<boolean> {
  loadedJudge = undefined;
  if (config?.enabled !== true || config.module == null) return false;
  const { module: modulePath } = config;
  const importModule = options.importModule ?? ((specifier: string) => import(specifier));
  try {
    const specifier = resolveModuleSpecifier(modulePath, options.basePath ?? process.cwd());
    const loaded = (await importModule(specifier)) as { default?: unknown } | undefined;
    const builder = loaded != null && 'default' in loaded ? loaded.default : loaded;
    if (typeof builder !== 'function') {
      logger.error(
        `[toolApprovalAutoMode] "${modulePath}" exports no judge builder; auto mode off`,
      );
      return false;
    }
    const judge: unknown = (builder as AutoModeJudgeModule)(config.options);
    if (typeof judge !== 'function') {
      logger.error(`[toolApprovalAutoMode] "${modulePath}" built no judge; auto mode off`);
      return false;
    }
    loadedJudge = judge as AutoModeJudge;
    logger.info(`[toolApprovalAutoMode] Judge loaded from "${modulePath}"`);
    return true;
  } catch (error) {
    logger.error(
      `[toolApprovalAutoMode] Judge "${modulePath}" failed to load; auto mode off`,
      error,
    );
    return false;
  }
}

function isVerdict(value: unknown): value is AutoModeJudgeVerdict {
  if (value == null || typeof value !== 'object') return false;
  const { verdict, rule, reason } = value as Record<string, unknown>;
  return (
    typeof verdict === 'string' &&
    JUDGE_VERDICTS.has(verdict) &&
    (rule === undefined || (typeof rule === 'string' && RULE_PATTERN.test(rule))) &&
    (reason === undefined || typeof reason === 'string')
  );
}

/** Only a bare `allow` lets the call go: a rule or an unknown key beside it is a contradiction. */
function isCleanAllow(verdict: AutoModeJudgeVerdict): boolean {
  return verdict.verdict === 'allow' && Object.keys(verdict).every((key) => ALLOW_KEYS.has(key));
}

function cardReason(verdict: AutoModeJudgeVerdict): string {
  const reason = verdict.reason ?? JUDGE_FAILURE_REASON;
  return verdict.rule ? `${CARD_HEADER}${reason} (${verdict.rule})` : `${CARD_HEADER}${reason}`;
}

function askedBySource(askedBy: ToolApprovalArbiterRequest['askedBy']): 'policy' | 'hook' {
  return askedBy.some((entry) => entry.pattern != null) ? 'hook' : 'policy';
}

function emitJudgeSpan(
  startedAt: number,
  request: ToolApprovalArbiterRequest,
  verdict: AutoModeJudgeVerdict,
  user: unknown,
): void {
  const attributes: Record<string, string | number> = {
    'snotra.approval.verdict': verdict.verdict,
    'snotra.approval.surface': 'librechat',
    'snotra.approval.asked_by': askedBySource(request.askedBy),
    'gen_ai.tool.name': request.toolName,
    'gen_ai.tool.call.id': request.toolUseId,
    'enduser.id': resolveLogtoSubject(user),
  };
  if (verdict.rule) attributes['snotra.approval.rule'] = verdict.rule;
  if (verdict.stage != null) attributes['snotra.approval.stage'] = verdict.stage;
  if (verdict.judgeMs != null) attributes['snotra.approval.judge_ms'] = verdict.judgeMs;
  trace
    .getTracer('snotra.approval-judge')
    .startSpan(APPROVAL_JUDGE_SPAN, { startTime: startedAt, attributes })
    .end();
}

/** The SDK arbiter of one run, over a loaded judge. */
export function buildToolApprovalArbiter(
  judge: AutoModeJudge,
  context: ToolApprovalAutoModeContext,
): ToolApprovalArbiter {
  return async (request, { signal }) => {
    const startedAt = Date.now();
    const [name, server] = splitMCPToolKey(request.toolName);
    const input: AutoModeJudgeInput = {
      surface: 'librechat',
      ...(context.agentName ? { agentName: context.agentName } : {}),
      userMessages: [...context.userMessages],
      answers: [],
      earlierUserMessages: [],
      call: { name, server: server ?? null, arguments: request.toolInput },
      askedBy: request.askedBy.map((entry) => ({
        source: entry.pattern != null ? ('hook' as const) : ('policy' as const),
        ...(entry.reason ? { reason: entry.reason } : {}),
      })),
      requiresHuman: false,
    };
    let verdict: AutoModeJudgeVerdict;
    try {
      const answer: unknown = await judge(input, { signal });
      verdict = isVerdict(answer) ? answer : { verdict: 'judge_unavailable' };
    } catch {
      verdict = { verdict: 'judge_unavailable' };
    }
    try {
      emitJudgeSpan(startedAt, request, verdict, context.user);
    } catch (error) {
      logger.warn('[toolApprovalAutoMode] judge span not emitted', error);
    }
    return isCleanAllow(verdict)
      ? { decision: 'allow' }
      : { decision: 'ask', reason: cardReason(verdict) };
  };
}

/**
 * A hook that keeps a card for the `humanOnly` patterns: the SDK never asks the arbiter then.
 * Every spelling of the tool counts, its MCP aliases included, as for the static policy; the
 * alias list is read at each call, so aliases a lazy subagent adds later count too.
 */
export function createHumanOnlyHook(
  patterns: readonly string[],
  aliases: readonly MCPToolAlias[] = [],
): HookCallback<'PreToolUse'> {
  return async (input) => {
    const names = getEquivalentToolNames(input.toolName, aliases);
    if (!names.some((name) => matchesToolApprovalPatterns(patterns, name))) return {};
    const output: PreToolUseHookOutput & { requiresHuman: true } = {
      decision: 'ask',
      reason: HUMAN_ONLY_REASON,
      requiresHuman: true,
    };
    return output;
  };
}

/** The auto mode of one run, or `undefined` when it is off or its judge did not load. */
export function resolveToolApprovalAutoMode(
  config: ToolApprovalAutoModeConfig | undefined,
  context: ToolApprovalAutoModeContext,
): ToolApprovalAutoModeWiring | undefined {
  if (config?.enabled !== true || loadedJudge == null) return undefined;
  return {
    arbiter: buildToolApprovalArbiter(loadedJudge, context),
    arbiterTimeoutMs: config.arbiterTimeoutMs ?? TOOL_APPROVAL_AUTO_MODE_DEFAULT_ARBITER_TIMEOUT_MS,
    humanOnly: config.humanOnly ?? [],
  };
}
