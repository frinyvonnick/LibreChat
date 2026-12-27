/**
 * Fork (snotra) typecheck-heap-8-gb: tsc gets an 8 GB heap unless NODE_OPTIONS sets one.
 *
 *   node --test scripts/snotra/typecheckHeap.test.mts
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tscNodeOptions } from './typecheckHeap.mts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const SCRIPT = join(ROOT, 'scripts/typecheck.mts');
const MEBIBYTE = 1024 * 1024;

test('tsc gets an 8 GB heap when NODE_OPTIONS sets none', () => {
  assert.deepEqual(tscNodeOptions(undefined), ['--max-old-space-size=8192']);
  assert.deepEqual(tscNodeOptions('--enable-source-maps'), ['--max-old-space-size=8192']);
});

test('a heap size set in NODE_OPTIONS wins, in either spelling Node accepts', () => {
  assert.deepEqual(tscNodeOptions('--max-old-space-size=3072'), []);
  assert.deepEqual(tscNodeOptions('--enable-source-maps --max_old_space_size=3072'), []);
});

/** Runs scripts/typecheck.mts without Bun on PATH against a stand-in tsc printing its heap. */
function heapLimitOfTsc(t: test.TestContext, nodeOptions?: string): number {
  const dir = mkdtempSync(join(tmpdir(), 'typecheck-heap-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const bin = join(dir, 'node_modules/typescript/bin');
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(dir, 'node_modules/typescript/package.json'), '{"name":"typescript"}\n');
  writeFileSync(
    join(bin, 'tsc'),
    "console.log(require('node:v8').getHeapStatistics().heap_size_limit);\n",
  );
  const path = join(dir, 'bin');
  mkdirSync(path);
  const { NODE_OPTIONS: _ignored, ...environment } = process.env;
  const result = spawnSync(process.execPath, [SCRIPT, '-p', 'tsconfig.json'], {
    cwd: dir,
    encoding: 'utf8',
    env: { ...environment, PATH: path, ...(nodeOptions ? { NODE_OPTIONS: nodeOptions } : {}) },
  });
  assert.equal(result.status, 0, result.stderr);
  return Number(result.stdout.trim());
}

test('the typecheck script starts tsc with the 8 GB heap', (t) => {
  assert.ok(heapLimitOfTsc(t) >= 8192 * MEBIBYTE);
});

test('the typecheck script keeps the heap size NODE_OPTIONS sets', (t) => {
  assert.ok(heapLimitOfTsc(t, '--max_old_space_size=3072') < 4096 * MEBIBYTE);
});
