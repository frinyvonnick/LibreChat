/**
 * Fork (snotra) windows-known-failures: the Windows jest runner ignores only the named failures.
 *
 *   node --test scripts/snotra/windowsKnownFailures.test.mts
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import {
  WINDOWS_KNOWN_FAILURES,
  unexpectedFailures,
  type JestReport,
} from './windowsKnownFailures.mts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const KNOWN = {
  spec: 'packages/api/src/a.spec.ts',
  test: 'group resolves a path',
  reason: 'drive letter',
};

function report(
  failedNames: string[],
  status = failedNames.length ? 'failed' : 'passed',
): JestReport {
  return {
    testResults: [
      {
        name: join(ROOT, 'packages/api/src/a.spec.ts'),
        status,
        assertionResults: [
          { fullName: 'group passes', status: 'passed' },
          ...failedNames.map((fullName) => ({ fullName, status: 'failed' })),
        ],
      },
    ],
  };
}

test('a named failure is ignored on Windows', () => {
  assert.deepEqual(
    unexpectedFailures(report(['group resolves a path']), ROOT, 'win32', [KNOWN]),
    [],
  );
});

test('any other failure on Windows is unexpected', () => {
  assert.deepEqual(
    unexpectedFailures(report(['group resolves a path', 'group breaks']), ROOT, 'win32', [KNOWN]),
    ['packages/api/src/a.spec.ts › group breaks'],
  );
});

test('the list does not apply outside Windows', () => {
  assert.deepEqual(unexpectedFailures(report(['group resolves a path']), ROOT, 'linux', [KNOWN]), [
    'packages/api/src/a.spec.ts › group resolves a path',
  ]);
});

test('a spec that did not run is unexpected', () => {
  assert.deepEqual(unexpectedFailures(report([], 'failed'), ROOT, 'win32', [KNOWN]), [
    'packages/api/src/a.spec.ts › (the spec did not run)',
  ]);
});

test('every known failure names an existing spec, its test title and a reason', () => {
  for (const failure of WINDOWS_KNOWN_FAILURES) {
    const source = readFileSync(join(ROOT, failure.spec), 'utf8');
    const titles = [...source.matchAll(/\b(?:test|it)\(\s*'([^']+)'/g)].map((match) => match[1]);
    assert.ok(
      titles.some((title) => failure.test.endsWith(` ${title}`)),
      `${failure.spec} no longer has « ${failure.test} »`,
    );
    assert.ok(failure.reason.length > 0);
  }
});
