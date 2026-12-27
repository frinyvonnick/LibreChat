/**
 * Runs scripts/typecheck.mts as contributors do, with no Bun on PATH so it falls back to
 * tsc, against a stand-in `typescript/bin/tsc` that crashes, reports type errors or passes.
 *
 *   node --test scripts/typecheck.test.mts
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { crashMessage, findCrash } from './typecheck.mts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = join(ROOT, 'scripts/typecheck.mts');
const PINNED = readFileSync(join(ROOT, '.bun-version'), 'utf8').trim();

const DIAGNOSTIC = "src/a.ts(1,7): error TS2322: Type 'number' is not assignable to type 'string'.";
const FATAL = 'FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory';

/** Behaves as `FAKE_TSC` says, the way the real compiler does in each case. */
const FAKE_TSC = `const mode = process.env.FAKE_TSC;
if (mode === 'crash') {
  const relation = new Map();
  relation.set = () => { throw new RangeError('Map maximum size exceeded'); };
  relation.set('8325,8900', 1);
}
if (mode === 'oom') {
  process.stderr.write(${JSON.stringify(`\n<--- Last few GCs --->\n\n${FATAL}\n`)});
  // V8 aborts with SIGABRT; SIGKILL ends the process by signal the same way without a core dump.
  process.kill(process.pid, 'SIGKILL');
}
if (mode === 'heap') {
  console.log(JSON.stringify(require('node:v8').getHeapStatistics().heap_size_limit));
  process.exit(0);
}
if (mode === 'errors') {
  console.log(${JSON.stringify(DIAGNOSTIC)});
  console.log('\\nFound 1 error in src/a.ts:1\\n');
  process.exit(2);
}
console.log(JSON.stringify(process.argv.slice(2)));
`;

interface Run {
  status: number | null;
  stdout: string;
  stderr: string;
}

function fixture(
  t: test.TestContext,
  environment: NodeJS.ProcessEnv = process.env,
): (mode: string) => Run {
  const dir = mkdtempSync(join(tmpdir(), 'typecheck-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const tsc = join(dir, 'node_modules/typescript/bin');
  mkdirSync(tsc, { recursive: true });
  writeFileSync(join(dir, 'node_modules/typescript/package.json'), '{"name":"typescript"}\n');
  writeFileSync(join(tsc, 'tsc'), FAKE_TSC);
  // An empty PATH holds no `bun`, so the script falls back to tsc as it does without Bun.
  const path = join(dir, 'bin');
  mkdirSync(path);
  return (mode) => {
    const result = spawnSync(process.execPath, [SCRIPT, '-p', 'tsconfig.json'], {
      cwd: dir,
      encoding: 'utf8',
      env: { ...environment, PATH: path, FAKE_TSC: mode },
    });
    return { status: result.status, stdout: result.stdout, stderr: result.stderr };
  };
}

test('a compiler crash ends with what to install instead of only a stack trace', (t) => {
  const run = fixture(t)('crash');
  assert.equal(run.status, 1);
  assert.match(run.stderr, /^ {4}at /m, 'the stack is still relayed');
  assert.match(
    run.stderr,
    /the TypeScript compiler crashed \(RangeError: Map maximum size exceeded\), so this project was not checked/,
  );
  assert.ok(run.stderr.includes(`Install Bun ${PINNED} (pinned in .bun-version)`), run.stderr);
  assert.ok(run.stderr.includes(`bash -s "bun-v${PINNED}"`), run.stderr);
});

test('a V8 abort is a crash and still fails', (t) => {
  const run = fixture(t)('oom');
  assert.equal(run.status, 1);
  assert.ok(run.stderr.includes(`the TypeScript compiler crashed (${FATAL})`), run.stderr);
});

test('type errors pass through unchanged with their exit code', (t) => {
  const run = fixture(t)('errors');
  assert.equal(run.status, 2);
  assert.ok(run.stdout.includes(DIAGNOSTIC), run.stdout);
  assert.doesNotMatch(run.stderr, /crashed/);
});

test('a clean check passes the project through to tsc and exits 0', (t) => {
  const run = fixture(t)('pass');
  assert.equal(run.status, 0);
  assert.deepEqual(JSON.parse(run.stdout), ['--noEmit', '-p', 'tsconfig.json']);
  assert.match(
    run.stderr,
    new RegExp(`falling back to tsc; install Bun ${PINNED.replace(/\./g, '\\.')}`),
  );
  assert.doesNotMatch(run.stderr, /crashed/);
});

/** Fork (snotra) typecheck-heap-8-gb: tsc of packages/api peaks near 6.4 GB. */
const MEBIBYTE = 1024 * 1024;

function withoutNodeOptions(): NodeJS.ProcessEnv {
  const { NODE_OPTIONS: _ignored, ...environment } = process.env;
  return environment;
}

test('tsc gets an 8 GB heap by default (fork snotra)', (t) => {
  const run = fixture(t, withoutNodeOptions())('heap');
  assert.equal(run.status, 0, run.stderr);
  assert.ok(JSON.parse(run.stdout) >= 8192 * MEBIBYTE, run.stdout);
});

test('a heap size set in NODE_OPTIONS wins over the 8 GB default (fork snotra)', (t) => {
  const run = fixture(t, { ...withoutNodeOptions(), NODE_OPTIONS: '--max-old-space-size=3072' })(
    'heap',
  );
  assert.equal(run.status, 0, run.stderr);
  assert.ok(JSON.parse(run.stdout) < 4096 * MEBIBYTE, run.stdout);
});

test('findCrash ignores output that reports diagnostics', () => {
  assert.equal(findCrash(`${DIAGNOSTIC}\nRangeError: x\n    at f (a.js:1:1)\n`), null);
  assert.equal(findCrash('Error: no stack follows this line\n'), null);
  assert.equal(findCrash(''), null);
});

test('findCrash names the exception, including TypeScript debug failures', () => {
  const stack = '    at Object.assert (_tsc.js:1:1)\n    at check (_tsc.js:2:2)\n';
  assert.equal(
    findCrash(
      `_tsc.js:1\n    throw e;\n    ^\n\nError: Debug Failure. False expression.\n${stack}`,
    ),
    'Error: Debug Failure. False expression.',
  );
  assert.equal(
    findCrash(`RangeError [ERR_OUT_OF_RANGE]: too big\n${stack}`),
    'RangeError [ERR_OUT_OF_RANGE]: too big',
  );
  assert.equal(findCrash(`<--- JS stacktrace --->\n${FATAL}\n`), FATAL);
});

test('crashMessage says the change is not at fault and how to get the pinned Bun', () => {
  const message = crashMessage('RangeError: Map maximum size exceeded\n');
  assert.ok(message.includes('(RangeError: Map maximum size exceeded)'), message);
  assert.ok(message.includes('not a\ntype error in your change'), message);
  assert.ok(message.includes(`Install Bun ${PINNED}`), message);
});
