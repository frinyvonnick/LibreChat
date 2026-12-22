/**
 * Snotra: patches the installed `@librechat/agents` so a prefix-cached server
 * (llama-server) re-reads the conversation as rarely as possible. Run by the
 * root `postinstall`, after every `npm ci` (Docker images included).
 *
 * - `summary-input-prefix`: when pruning drops the oldest messages, the graph
 *   asked for a summary of the pruned window (`windowMessages: context`), which
 *   differs from the previous request at its first message. The patch sends the
 *   unpruned provider history instead (`providerMessages`); the summarize node
 *   still bounds it to the context budget (`boundSummarizationInput`).
 *   Upstream: LibreChat-AI/agents#808 (idea), #844 (`prunedMessages`, open).
 * - `preventive-summary`: the graph summarized only after a prune had dropped
 *   messages. With `summarization.trigger` set, it now summarizes as soon as the
 *   trigger is reached, before any prune. Upstream: LibreChat-AI/agents#796.
 * - `long-last-turn`: the recent window kept a long last turn whole (hundreds of
 *   tool calls for the Coder agent), so a summary freed almost nothing. It now
 *   cuts inside that turn, as it already did for a single-turn conversation.
 * - `held-cut`: once over budget, the prune recomputed its cut at every call, so
 *   each request started one message later. It now cuts down to a low level
 *   (`PRUNE_FLOOR_RATIO` of the budget) and keeps that cut until the budget is
 *   reached again: one re-read per level.
 * - `summary-exit-*`: every summary exit without a summary is logged at `warn`
 *   with its cause (`errorCode`), never silently. Upstream: LibreChat-AI/agents#640.
 *
 * Each file must hold the original code exactly once, or the patched code: any
 * other state (a new version that moved or changed the code) fails the install,
 * so an upgrade cannot drop a patch silently. Behaviour tests:
 * `packages/api/src/agents/__tests__/summarization-prefix.test.ts`,
 * `packages/api/src/agents/__tests__/compaction-preventive.test.ts`; patch test:
 * `scripts/snotra-patch-agents.test.mts`.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Share of the pruning budget the prune cuts down to, so the cut holds until the budget. */
export const PRUNE_FLOOR_RATIO = 0.6;

type Target = 'graph' | 'recency' | 'prune' | 'summarize';

export const TARGET_FILES: Record<Target, string[]> = {
  graph: ['dist/esm/graphs/Graph.mjs', 'dist/cjs/graphs/Graph.cjs'],
  recency: ['dist/esm/messages/recency.mjs', 'dist/cjs/messages/recency.cjs'],
  prune: ['dist/esm/messages/prune.mjs', 'dist/cjs/messages/prune.cjs'],
  summarize: ['dist/esm/summarization/node.mjs', 'dist/cjs/summarization/node.cjs'],
};

type Patch = {
  name: string;
  target: Target;
  /** The code to change; it must appear exactly once. */
  original: RegExp;
  /** What the patched code holds once, and the original never. */
  patched: RegExp;
  replace: (match: string, ...groups: string[]) => string;
};

const marker = (name: string) => `/* snotra:${name} */`;
const markerPattern = (name: string) => new RegExp(marker(name).replace(/[*/]/g, '\\$&'), 'g');

/** The trigger's request, as each build prints it; `\s` absorbs the indentation. */
const triggerRequest = (window: string) =>
  `summarizationRequest:\\s*\\{\\s*remainingContextTokens: remainingContextTokens \\?\\? 0,\\s*windowMessages: ${window},\\s*agentId: agentId \\|\\| agentContext\\.agentId`;

/** A log call, with or without the CommonJS module prefix. */
const emitLog = (level: string, scope: string, message: string) =>
  `((?:[\\w$]+\\.)?emitAgentLog)\\(config, "${level}", "${scope}", "${message.replace(/[.()]/g, '\\$&')}", \\{`;

export const PATCHES: Patch[] = [
  {
    name: 'summary-input-prefix',
    target: 'graph',
    original: new RegExp(triggerRequest('context'), 'g'),
    patched: new RegExp(triggerRequest('providerMessages'), 'g'),
    replace: (match) =>
      match.replace('windowMessages: context', 'windowMessages: providerMessages'),
  },
  {
    name: 'preventive-summary',
    target: 'graph',
    original:
      /if \(agentContext\.summarizationEnabled === true && Array\.isArray\(messagesToRefine\) && messagesToRefine\.length > 0\) \{(\s*)const shouldSkip = agentContext\.summarizationExhausted \|\| agentContext\.shouldSkipSummarization\(messages\.length\);(\s*)if \(!shouldSkip && ((?:[\w$]+\.)?shouldTriggerSummarization)\(\{([\s\S]*?)messagesToRefineCount: messagesToRefine\.length(\s*)\}\)\) \{/g,
    patched: markerPattern('preventive-summary'),
    replace: (_match, indentSkip, indentIf, trigger, body, indentEnd) =>
      `const preventiveSummarization = ${marker('preventive-summary')} agentContext.summarizationEnabled === true && Array.isArray(messagesToRefine) && messagesToRefine.length === 0 && agentContext.summarizationConfig?.trigger != null && !agentContext.summarizationExhausted && !agentContext.shouldSkipSummarization(messages.length) && ${trigger}({${body}messagesToRefineCount: 1${indentEnd}});` +
      `${indentIf}if (agentContext.summarizationEnabled === true && Array.isArray(messagesToRefine) && (messagesToRefine.length > 0 || preventiveSummarization)) {` +
      `${indentSkip}const shouldSkip = agentContext.summarizationExhausted || agentContext.shouldSkipSummarization(messages.length);` +
      `${indentIf}if (!shouldSkip && (preventiveSummarization || ${trigger}({${body}messagesToRefineCount: messagesToRefine.length${indentEnd}}))) {`,
  },
  {
    name: 'summary-exit-capped',
    target: 'graph',
    original: new RegExp(
      emitLog('debug', 'graph', 'Summarization skipped — no new messages or per-run cap reached'),
      'g',
    ),
    patched: markerPattern('summary-exit-capped'),
    replace: (match, emit) =>
      match
        .replace(
          `${emit}(config, "debug"`,
          `${emit}(config, agentContext.summarizationExhausted ? "warn" : "debug"`,
        )
        .replace(
          /\{$/,
          `{ ${marker('summary-exit-capped')} errorCode: agentContext.summarizationExhausted ? "exhausted" : "no_new_messages",`,
        ),
  },
  {
    name: 'long-last-turn',
    target: 'recency',
    original:
      /(\n\s*)return \{\s*head: messages\.slice\(0, tailStartIndex\),\s*tail: messages\.slice\(tailStartIndex\),\s*tailTurnCount,\s*tailStartIndex,\s*usedIntraTurnFallback: false\s*\};\s*\}\s*function inspectPairingBalancedWindow/g,
    patched: markerPattern('long-last-turn'),
    replace: (match, indent) =>
      `${indent}${marker('long-last-turn')}` +
      `${indent}if (tailStartIndex === lastTurnStart && lastTurnStart > turnStarts[0] && options.intraTurnTokens != null && Number.isFinite(options.intraTurnTokens) && options.intraTurnTokens > 0 && tokenCounter != null) {` +
      `${indent}\tconst lastTurn = messages.slice(lastTurnStart);` +
      `${indent}\tconst lastTurnBoundary = findIntraTurnBoundary(lastTurn, (index) => countMessageAt(lastTurnStart + index), options.intraTurnTokens, lastTurn.length, options.provider);` +
      `${indent}\tif (lastTurnBoundary != null) return { head: messages.slice(0, lastTurnStart + lastTurnBoundary), tail: messages.slice(lastTurnStart + lastTurnBoundary), tailTurnCount, tailStartIndex: lastTurnStart + lastTurnBoundary, usedIntraTurnFallback: true };` +
      `${indent}}` +
      match,
  },
  {
    name: 'held-cut',
    target: 'prune',
    original:
      /const rawSpaceBudget = calibrationRatio > 0 \? Math\.round\(pruningBudget \/ calibrationRatio\) : pruningBudget;/g,
    patched: markerPattern('held-cut'),
    replace: () =>
      [
        marker('held-cut'),
        'const heldCutSystemFirst = params.messages[0]?.getType() === "system";',
        'if (factoryParams.thinkingEnabled !== true && lastCutOffIndex > (heldCutSystemFirst ? 1 : 0) && lastCutOffIndex < params.messages.length) {',
        '\tlet heldCutTokens = heldCutSystemFirst ? indexTokenCountMap[0] ?? 0 : 0;',
        '\tfor (let i = lastCutOffIndex; i < params.messages.length; i++) heldCutTokens += indexTokenCountMap[i] ?? 0;',
        '\tconst heldCutTotal = Math.round(heldCutTokens * calibrationRatio) + calibratedReplyPrimerTokens + (heldCutSystemFirst ? 0 : currentInstructionTokens);',
        '\tif (heldCutTotal <= pruningBudget) {',
        '\t\tconst heldCut = repairOrphanedToolMessages({ context: heldCutSystemFirst ? [params.messages[0], ...params.messages.slice(lastCutOffIndex)] : params.messages.slice(lastCutOffIndex), allMessages: params.messages, tokenCounter: factoryParams.tokenCounter, indexTokenCountMap });',
        '\t\tfactoryParams.log?.("debug", "Pruning held at the previous cut", { cutIndex: lastCutOffIndex, contextTokens: heldCutTotal, pruningBudget });',
        '\t\tconst heldCutRefine = params.messages.slice(heldCutSystemFirst ? 1 : 0, lastCutOffIndex);',
        '\t\tif (heldCut.droppedMessages.length > 0) appendItems(heldCutRefine, heldCut.droppedMessages);',
        '\t\treturn { context: heldCut.context, indexTokenCountMap, messagesToRefine: heldCutRefine, prePruneContextTokens: calibratedTotalTokens, remainingContextTokens: Math.max(0, pruningBudget - heldCutTotal), contextPressure, originalToolContent: originalToolContent.size > 0 ? originalToolContent : void 0, newOriginalToolContent, calibrationRatio, fadingTier, resolvedInstructionOverhead: bestInstructionOverhead, contextBudget: pruningBudget, effectiveInstructionTokens: currentInstructionTokens, heldCutIndex: lastCutOffIndex };',
        '\t}',
        '}',
        'const lowLevelLastTokens = Math.round(((indexTokenCountMap[params.messages.length - 1] ?? 0) + (indexTokenCountMap[params.messages.length - 2] ?? 0)) * calibrationRatio);',
        `const lowLevelBudget = Math.round(pruningBudget * ${PRUNE_FLOOR_RATIO});`,
        'const cutBudget = factoryParams.thinkingEnabled !== true && lowLevelBudget > currentInstructionTokens + calibratedReplyPrimerTokens + lowLevelLastTokens ? lowLevelBudget : pruningBudget;',
        'if (cutBudget < pruningBudget) factoryParams.log?.("info", "Pruning down to the low level", { lowLevelBudget: cutBudget, pruningBudget, calibratedTotalTokens });',
        'const rawSpaceBudget = calibrationRatio > 0 ? Math.round(cutBudget / calibrationRatio) : cutBudget;',
      ].join('\n\t\t'),
  },
  /** The graph rebuilds the prune whenever its projection changes; the held cut survives it,
   *  as the calibration and the fading tier do, until the next summary. */
  {
    name: 'held-cut-seed',
    target: 'prune',
    original: /let lastCutOffIndex = 0;/g,
    patched: markerPattern('held-cut-seed'),
    replace: () =>
      `let lastCutOffIndex = ${marker('held-cut-seed')} factoryParams.heldCutIndex ?? 0;`,
  },
  {
    name: 'held-cut-result',
    target: 'prune',
    original:
      /(lastCutOffIndex = Math\.max\(params\.messages\.length - \(context\.length - \(context\[0\]\?\.getType\(\) === "system" \? 1 : 0\)\), 0\);)(\s*)return \{/g,
    patched: markerPattern('held-cut-result'),
    /** Orphan tool results dropped inside the window shift the count: hold the first kept message itself. */
    replace: (_match, assignment, indent) =>
      `${assignment}${indent}${marker('held-cut-result')} { const heldCutFirst = params.messages.indexOf(context[context[0]?.getType() === "system" ? 1 : 0]); if (heldCutFirst > 0) lastCutOffIndex = heldCutFirst; }${indent}return { heldCutIndex: lastCutOffIndex,`,
  },
  {
    name: 'held-cut-factory',
    target: 'graph',
    original: /fadingTier: agentContext\.fadingTier,(\s*)getInstructionTokens/g,
    patched: markerPattern('held-cut-factory'),
    replace: (_match, indent) =>
      `fadingTier: agentContext.fadingTier,${indent}${marker('held-cut-factory')} heldCutIndex: agentContext.heldCut != null && agentContext.heldCut.summaryVersion === agentContext.summaryVersion ? agentContext.heldCut.index : 0,${indent}getInstructionTokens`,
  },
  {
    name: 'held-cut-store',
    target: 'graph',
    original:
      /resolvedInstructionOverhead, contextBudget, effectiveInstructionTokens \} = agentContext\.pruneMessages\(\{([\s\S]*?)agentContext\.fadingTier = fadingTier;/g,
    patched: markerPattern('held-cut-store'),
    replace: (_match, call) =>
      `resolvedInstructionOverhead, contextBudget, effectiveInstructionTokens, heldCutIndex } = agentContext.pruneMessages({${call}agentContext.fadingTier = fadingTier; ${marker('held-cut-store')} agentContext.heldCut = { index: heldCutIndex ?? 0, summaryVersion: agentContext.summaryVersion };`,
  },
  {
    name: 'summary-exit-exhausted',
    target: 'summarize',
    original: new RegExp(
      emitLog(
        'warn',
        'summarize',
        'Summarization skipped — consecutive attempts produced no usable summary',
      ),
      'g',
    ),
    patched: markerPattern('summary-exit-exhausted'),
    replace: (match) => `${match} ${marker('summary-exit-exhausted')} errorCode: "exhausted",`,
  },
  {
    name: 'summary-exit-instructions',
    target: 'summarize',
    original: new RegExp(
      emitLog(
        'warn',
        'summarize',
        'Summarization skipped, instructions exceed context budget. Reduce the number of tools or increase maxContextTokens.',
      ),
      'g',
    ),
    patched: markerPattern('summary-exit-instructions'),
    replace: (match) =>
      `${match} ${marker('summary-exit-instructions')} errorCode: "instructions_exceed_budget",`,
  },
  {
    name: 'summary-exit-recency',
    target: 'summarize',
    original: new RegExp(
      emitLog('debug', 'summarize', 'Summarization skipped — recency window retains all messages'),
      'g',
    ),
    patched: markerPattern('summary-exit-recency'),
    replace: (match, emit) =>
      `${match.replace(`${emit}(config, "debug"`, `${emit}(config, "warn"`)} ${marker('summary-exit-recency')} errorCode: "nothing_to_summarize",`,
  },
  {
    name: 'summary-exit-failed',
    target: 'summarize',
    original:
      /log\("warn", `Summarization failed during \$\{preservationReason\}; keeping history unchanged`\);/g,
    patched: markerPattern('summary-exit-failed'),
    replace: () =>
      `log("warn", \`Summarization failed during \${preservationReason}; keeping history unchanged\`, { ${marker('summary-exit-failed')} errorCode });`,
  },
  {
    name: 'summary-exit-empty',
    target: 'summarize',
    original: /log\("warn", "Summarization produced empty output", \{/g,
    patched: markerPattern('summary-exit-empty'),
    replace: (match) => `${match} ${marker('summary-exit-empty')} errorCode: "empty_output",`,
  },
];

/** Applies every patch of `target` to `source`; throws, naming the patch, on any unexpected state. */
export function patchSource(source: string, file: string, target: Target): string {
  let next = source;
  for (const patch of PATCHES.filter((candidate) => candidate.target === target)) {
    const originalCount = next.match(patch.original)?.length ?? 0;
    const patchedCount = next.match(patch.patched)?.length ?? 0;
    if (patchedCount === 1) continue;
    if (originalCount !== 1 || patchedCount !== 0) {
      throw new Error(
        `snotra-patch-agents: ${file} holds the code of patch "${patch.name}" ${originalCount} time(s) unpatched and ${patchedCount} time(s) patched; expected one. Re-check the patch against this @librechat/agents version.`,
      );
    }
    next = next.replace(
      patch.original,
      patch.replace as (match: string, ...groups: unknown[]) => string,
    );
  }
  return next;
}

/** The package exports no `package.json`: its root is two folders above the CommonJS entry. */
function packageRoot(): string {
  const require = createRequire(import.meta.url);
  return join(dirname(require.resolve('@librechat/agents')), '..', '..');
}

export function patchPackage(root: string): void {
  for (const [target, files] of Object.entries(TARGET_FILES) as [Target, string[]][]) {
    for (const relative of files) {
      const file = join(root, relative);
      const source = readFileSync(file, 'utf8');
      const next = patchSource(source, file, target);
      if (next !== source) writeFileSync(file, next);
      console.log(
        `snotra-patch-agents: ${relative} ${next === source ? 'already patched' : 'patched'}`,
      );
    }
  }
}

if (
  process.argv[1] != null &&
  resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase()
)
  patchPackage(packageRoot());
