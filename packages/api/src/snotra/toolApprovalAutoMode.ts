/**
 * Fork (snotra) tool-approval-auto-mode: the SDK's `humanInTheLoop.arbiter` (fork of
 * `@librechat/agents`, `src/snotra/toolApprovalArbiter.ts`) asks a judge about each call the
 * approval hooks put under a card, before a person sees it. The judge is a module named in
 * `snotra.toolApprovalAutoMode` of librechat.yaml, loaded once at startup like the approval hooks
 * (`hookLoader.ts`); its code lives in Snotra (`librechat/auto-mode/judge.mjs`).
 *
 * The judge sees what the person typed this turn (`userMessages`), their answers to
 * `ask_user_question` and the turns they typed earlier (`./toolApprovalConversation`), the call
 * split into tool and server, and who asked for the card; never the agent's text nor tool results.
 * Who asked is named as the judge expects it: `yaml` for the static policy, `annotation` for the
 * MCP annotation hook, `hook:<module>` for a hook module. The name comes from the hook that
 * returned the ask (`runtime.ts` records it per call), never from the SDK's matcher pattern; a
 * card no recorded hook explains goes as `unknown`, which the judge never clears in one token.
 * Its verdict
 * becomes `allow`, or a card headed « Pourquoi cette carte : » with its reason and rule. A judge
 * that did not load leaves no arbiter, so the cards stay as they are; a judge that throws or
 * answers outside its contract keeps the card. The `humanOnly` patterns always keep a card: a
 * hook asks for them with `requiresHuman`, and the SDK then never asks the arbiter.
 *
 * One span `librechat.approval.judge` per decision: verdict, stage, rule, duration, where the card
 * came from, the tool and the person's Logto `sub`. Never the arguments nor the judge's reason, a
 * text written by a model that read possibly crafted arguments.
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
import type { ToolApprovalConversation } from './toolApprovalConversation';
import type { MCPToolAlias } from '~/tools/classification';
import { EMPTY_TOOL_APPROVAL_CONVERSATION } from './toolApprovalConversation';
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
/** The source of a card the judge reads; anything else goes as {@link UNKNOWN_ASK_SOURCE}. */
const ASK_SOURCE_PATTERN = /^(?:yaml|annotation|hook:[a-z0-9][a-z0-9._-]*)$/;
/** A card no recorded hook explains: not in the judge's first-stage list, so it goes to stage 2. */
export const UNKNOWN_ASK_SOURCE = 'unknown';

/** `snotra.toolApprovalAutoMode` of librechat.yaml (`toolApprovalAutoModeSchema`, defaults optional). */
export interface ToolApprovalAutoModeConfig {
  enabled?: boolean;
  module?: string;
  options?: Record<string, unknown>;
  humanOnly?: string[];
  arbiterTimeoutMs?: number;
  conversation?: Record<string, unknown>;
}

export interface AutoModeJudgeInput {
  surface: 'librechat';
  agentName?: string;
  userMessages: string[];
  answers: Array<{ question?: string; answer: string }>;
  earlierUserMessages: string[];
  call: { name: string; server: string | null; arguments: Record<string, unknown> };
  askedBy: Array<{ source: string; reason?: string }>;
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

/**
 * Which hook asked for each call of a run, in the order the hooks were registered: the SDK folds
 * their outputs in that order, so the n-th recorded source names the n-th entry of `askedBy`.
 */
export class ToolApprovalAskSources {
  readonly #byCall = new Map<string, Array<{ order: number; source: string }>>();

  record(toolUseId: string, order: number, source: string): void {
    const entries = this.#byCall.get(toolUseId) ?? [];
    entries.push({ order, source });
    this.#byCall.set(toolUseId, entries);
  }

  /** Forgets every call: the run stopped, and calls the judge never saw leave nothing behind. */
  clear(): void {
    this.#byCall.clear();
  }

  /** The sources of one call, in fold order; forgets them. */
  take(toolUseId: string): string[] {
    const entries = this.#byCall.get(toolUseId) ?? [];
    this.#byCall.delete(toolUseId);
    return [...entries].sort((left, right) => left.order - right.order).map(({ source }) => source);
  }
}

/** Per-run context of the arbiter. */
export interface ToolApprovalAutoModeContext {
  userMessages: readonly string[];
  agentName?: string;
  user?: unknown;
  /** Reads the conversation when the judge is asked (`loadToolApprovalConversation`). */
  conversation?: () => Promise<ToolApprovalConversation>;
  /** Filled by the hooks of `buildHITLRunWiring`; absent, every source is unknown. */
  askSources?: ToolApprovalAskSources;
}

/** What `buildHITLRunWiring` needs to turn the auto mode on for one run. */
export interface ToolApprovalAutoModeWiring {
  arbiter: ToolApprovalArbiter;
  arbiterTimeoutMs: number;
  humanOnly: readonly string[];
  askSources: ToolApprovalAskSources;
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

/** Pairs each `askedBy` entry with the hook recorded for it; a count that differs pairs none. */
function nameAskSources(
  askedBy: ToolApprovalArbiterRequest['askedBy'],
  recorded: readonly string[],
): string[] {
  return askedBy.map((_entry, index) => {
    const source = recorded.length === askedBy.length ? recorded[index] : undefined;
    return source != null && ASK_SOURCE_PATTERN.test(source) ? source : UNKNOWN_ASK_SOURCE;
  });
}

function isTextList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

/** The conversation, or nothing once the call is aborted: a slow read never holds the card back. */
function untilAborted(
  read: Promise<ToolApprovalConversation>,
  signal: AbortSignal,
): Promise<ToolApprovalConversation> {
  if (signal.aborted) return Promise.resolve(EMPTY_TOOL_APPROVAL_CONVERSATION);
  return new Promise((resolve) => {
    const onAbort = () => resolve(EMPTY_TOOL_APPROVAL_CONVERSATION);
    signal.addEventListener('abort', onAbort, { once: true });
    void read.then((conversation) => {
      signal.removeEventListener('abort', onAbort);
      resolve(conversation);
    });
  });
}

/** The conversation as the judge's contract types it; anything else is dropped. */
async function readConversation(
  conversation: ToolApprovalAutoModeContext['conversation'],
): Promise<ToolApprovalConversation> {
  if (conversation == null) return EMPTY_TOOL_APPROVAL_CONVERSATION;
  try {
    const read: unknown = await conversation();
    if (read == null || typeof read !== 'object') return EMPTY_TOOL_APPROVAL_CONVERSATION;
    const { answers, earlierUserMessages } = read as Record<string, unknown>;
    return {
      answers: Array.isArray(answers)
        ? answers.flatMap((entry: unknown) => {
            if (entry == null || typeof entry !== 'object') return [];
            const { question, answer } = entry as Record<string, unknown>;
            if (typeof answer !== 'string') return [];
            return [{ ...(typeof question === 'string' && { question }), answer }];
          })
        : [],
      earlierUserMessages: isTextList(earlierUserMessages) ? [...earlierUserMessages] : [],
    };
  } catch {
    return EMPTY_TOOL_APPROVAL_CONVERSATION;
  }
}

function emitJudgeSpan(
  startedAt: number,
  request: ToolApprovalArbiterRequest,
  askedBy: readonly string[],
  verdict: AutoModeJudgeVerdict,
  user: unknown,
): void {
  const attributes: Record<string, string | number> = {
    'snotra.approval.verdict': verdict.verdict,
    'snotra.approval.surface': 'librechat',
    'snotra.approval.asked_by': [...new Set(askedBy)].join(',') || UNKNOWN_ASK_SOURCE,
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
  /** Read once per run: the stored branch does not change while the run asks. */
  let conversationRead: Promise<ToolApprovalConversation> | undefined;
  return async (request, { signal }) => {
    const startedAt = Date.now();
    const [name, server] = splitMCPToolKey(request.toolName);
    const sources = nameAskSources(
      request.askedBy,
      context.askSources?.take(request.toolUseId) ?? [],
    );
    conversationRead ??= readConversation(context.conversation);
    const { answers, earlierUserMessages } = await untilAborted(conversationRead, signal);
    const input: AutoModeJudgeInput = {
      surface: 'librechat',
      ...(context.agentName ? { agentName: context.agentName } : {}),
      userMessages: [...context.userMessages],
      answers,
      earlierUserMessages,
      call: { name, server: server ?? null, arguments: request.toolInput },
      askedBy: request.askedBy.map((entry, index) => ({
        source: sources[index],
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
      emitJudgeSpan(startedAt, request, sources, verdict, context.user);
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
  const askSources = new ToolApprovalAskSources();
  return {
    arbiter: buildToolApprovalArbiter(loadedJudge, { ...context, askSources }),
    arbiterTimeoutMs: config.arbiterTimeoutMs ?? TOOL_APPROVAL_AUTO_MODE_DEFAULT_ARBITER_TIMEOUT_MS,
    humanOnly: config.humanOnly ?? [],
    askSources,
  };
}
