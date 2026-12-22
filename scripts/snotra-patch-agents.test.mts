import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { PATCHES, TARGET_FILES, patchSource } from './snotra-patch-agents.mts';

const require = createRequire(import.meta.url);
const packageRoot = join(dirname(require.resolve('@librechat/agents')), '..', '..');

describe('snotra-patch-agents', () => {
  it('refuses, naming the patch, when the code it changes is missing', () => {
    assert.throws(
      () => patchSource('export {};\n', 'Graph.mjs', 'graph'),
      /Graph\.mjs holds the code of patch "summary-input-prefix" 0 time\(s\) unpatched and 0 time\(s\) patched/,
    );
  });

  it('refuses when the code it changes appears twice', () => {
    const line = 'log("warn", "Summarization produced empty output", {';
    const others = PATCHES.filter(
      (patch) => patch.target === 'summarize' && patch.name !== 'summary-exit-empty',
    );
    /** The other patches of the file see their marker, so only the doubled one is judged. */
    const source = [line, line, ...others.map((patch) => `/* snotra:${patch.name} */`)].join('\n');
    assert.throws(
      () => patchSource(source, 'node.mjs', 'summarize'),
      /"summary-exit-empty" 2 time\(s\) unpatched/,
    );
  });

  it('patches once, then leaves the patched code as it is', () => {
    const others = PATCHES.filter(
      (patch) => patch.target === 'summarize' && patch.name !== 'summary-exit-empty',
    );
    const source = [
      'log("warn", "Summarization produced empty output", {',
      ...others.map((patch) => `/* snotra:${patch.name} */`),
    ].join('\n');
    const patched = patchSource(source, 'node.mjs', 'summarize');
    assert.match(patched, /\/\* snotra:summary-exit-empty \*\/ errorCode: "empty_output",/);
    assert.equal(patchSource(patched, 'node.mjs', 'summarize'), patched);
  });

  it('finds every patch applied once in the installed package', () => {
    for (const [target, files] of Object.entries(TARGET_FILES)) {
      for (const relative of files) {
        const source = readFileSync(join(packageRoot, relative), 'utf8');
        assert.equal(
          patchSource(source, relative, target as keyof typeof TARGET_FILES),
          source,
          relative,
        );
      }
    }
  });
});
