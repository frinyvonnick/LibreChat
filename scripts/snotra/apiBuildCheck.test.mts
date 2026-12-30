/**
 * Fork (snotra) pre-push-api-build: the pre-push builds packages/api with tsdown, as CI does,
 * so a declaration tsdown refuses (TS9007 and the other isolated-declaration errors) fails the push.
 *
 *   node --test scripts/snotra/apiBuildCheck.test.mts
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { API_BUILDS, runApiBuild } from './apiBuildCheck.mts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
/** The arguments scripts/pre-push.mts gives the static checks (CHECK_ARGS there). */
const PRE_PUSH_ARGS = ['--full', '--skip', 'config-tests'];

/** The state `--list` reports for the API build check, or null when the check does not exist. */
function apiBuildState(file: string): string | null {
  const run = spawnSync(
    process.execPath,
    [join(ROOT, 'scripts/static-checks.mts'), ...PRE_PUSH_ARGS, '--list', file],
    { cwd: ROOT, encoding: 'utf8' },
  );
  assert.equal(run.status, 0, run.stderr);
  const line = run.stdout.split('\n').find((entry) => entry.includes('(api-build)'));
  return line ? line.slice(line.indexOf('(api-build)') + '(api-build)'.length).trim() : null;
}

test('with the pre-push arguments, a change under packages/api builds the API', () => {
  assert.equal(apiBuildState('packages/api/src/index.ts'), 'would run');
});

test('with the pre-push arguments, a change to data-provider builds the API that consumes it', () => {
  assert.equal(apiBuildState('packages/data-provider/src/index.ts'), 'would run');
});

test('a change outside the API and its packages does not build it', () => {
  assert.equal(apiBuildState('client/src/main.jsx'), 'not affected');
  assert.equal(apiBuildState('packages/api/README.md'), 'not affected');
});

// The two tests below cover the check's own relay only. The build order and a failed planned build
// come from runPlannedBuilds, tested in scripts/static-checks-pool.test.mts ("runPlannedBuilds
// deduplicates builds, runs sibling builds in parallel, and isolates failures").

test('the check asks for the API build and the packages it imports', async () => {
  const requested: string[][] = [];
  const outcome = await runApiBuild(async (scripts) => {
    requested.push(scripts);
    return null;
  });
  assert.deepEqual(outcome, { ok: true });
  assert.deepEqual(requested, [API_BUILDS]);
  assert.deepEqual(API_BUILDS, ['build:data-provider', 'build:data-schemas', 'build:api']);
});

test('a failed build fails the check with the build output', async () => {
  const failure = {
    ok: false,
    output: 'npm run build:api failed:\nTS9007: Function must have an explicit return type',
  };
  assert.deepEqual(await runApiBuild(async () => failure), failure);
});
