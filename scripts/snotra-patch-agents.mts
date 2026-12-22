/**
 * Snotra: patches the installed `@librechat/agents` so a compaction request
 * keeps the prefix of the request before it. Run by the root `postinstall`,
 * after every `npm ci` (Docker images included).
 *
 * When pruning drops the oldest messages, the graph asks for a summary of the
 * pruned window (`windowMessages: context`). That window starts after the
 * dropped messages, so the summarization request differs from the previous
 * request at its first message and a prefix-cached server re-reads the whole
 * conversation. The patch sends the unpruned provider history instead
 * (`providerMessages`); the summarize node still bounds it to the context
 * budget (`boundSummarizationInput`).
 *
 * Each file must hold the original text exactly once, or the patched text: any
 * other state (a new version that moved or changed the code) fails the install,
 * so an upgrade cannot drop the patch silently. Behaviour test:
 * `packages/api/src/agents/__tests__/summarization-prefix.test.ts`.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

/** The trigger's request, as each build prints it; `\s` absorbs the indentation. */
const triggerRequest = (window: string) =>
  `summarizationRequest:\\s*\\{\\s*remainingContextTokens: remainingContextTokens \\?\\? 0,\\s*windowMessages: ${window},\\s*agentId: agentId \\|\\| agentContext\\.agentId`;

function patchSource(source: string, file: string): string {
  const original = new RegExp(triggerRequest('context'), 'g');
  const patched = new RegExp(triggerRequest('providerMessages'), 'g');
  const originalCount = source.match(original)?.length ?? 0;
  const patchedCount = source.match(patched)?.length ?? 0;
  if (originalCount === 0 && patchedCount === 1) return source;
  if (originalCount !== 1 || patchedCount !== 0) {
    throw new Error(
      `snotra-patch-agents: ${file} holds the summarization trigger ${originalCount} time(s) unpatched and ${patchedCount} time(s) patched; expected one. Re-check the patch against this @librechat/agents version.`,
    );
  }
  return source.replace(original, (match) =>
    match.replace('windowMessages: context', 'windowMessages: providerMessages'),
  );
}

/** The package exports no `package.json`: its root is two folders above the CommonJS entry. */
function packageRoot(): string {
  const require = createRequire(import.meta.url);
  return join(dirname(require.resolve('@librechat/agents')), '..', '..');
}

function main(): void {
  const root = packageRoot();
  for (const relative of ['dist/esm/graphs/Graph.mjs', 'dist/cjs/graphs/Graph.cjs']) {
    const file = join(root, relative);
    const source = readFileSync(file, 'utf8');
    const next = patchSource(source, file);
    if (next !== source) writeFileSync(file, next);
    console.log(
      `snotra-patch-agents: ${relative} ${next === source ? 'already patched' : 'patched'}`,
    );
  }
}

main();
