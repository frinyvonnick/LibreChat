/**
 * Fork (snotra) windows-known-failures: upstream tests that fail on Windows only, with no effect in
 * production (Linux). The fork leaves them untouched (seams first); the Windows jest runner
 * (`jestKnownFailures.mts`) ignores exactly these named failures and fails on any other.
 */

import { relative, sep } from 'node:path';

export type KnownFailure = {
  /** Spec path from the repository root, with forward slashes. */
  spec: string;
  /** Jest full name: the describe titles and the test title, joined by spaces. */
  test: string;
  /** Why it fails on Windows, and why production does not care. */
  reason: string;
};

export const WINDOWS_KNOWN_FAILURES: readonly KnownFailure[] = [
  {
    spec: 'packages/api/src/agents/hitl/hookLoader.spec.ts',
    test: 'loadToolApprovalHooks module specifier resolution resolves a ./ relative path to a file:// URL',
    reason:
      'path.resolve puts the current drive before the base /srv/app; the expected URL assumes Linux, where production runs',
  },
];

type JestAssertion = { fullName: string; status: string };
type JestFileResult = {
  name: string;
  status: string;
  message?: string;
  assertionResults: JestAssertion[];
};
export type JestReport = { testResults: JestFileResult[] };

/**
 * The failures of a jest `--json` report that no known failure names, as `spec › test` lines. A
 * spec that failed without a failed test (it did not compile or load) is always unexpected. The
 * list only applies on Windows: elsewhere every failure is unexpected.
 */
export function unexpectedFailures(
  report: JestReport,
  root: string,
  platform: NodeJS.Platform,
  known: readonly KnownFailure[] = WINDOWS_KNOWN_FAILURES,
): string[] {
  const applicable = platform === 'win32' ? known : [];
  const unexpected: string[] = [];
  for (const file of report.testResults) {
    const spec = relative(root, file.name).split(sep).join('/');
    const failed = file.assertionResults.filter((assertion) => assertion.status === 'failed');
    if (file.status === 'failed' && failed.length === 0) {
      unexpected.push(`${spec} › (the spec did not run)`);
      continue;
    }
    for (const assertion of failed) {
      const isKnown = applicable.some(
        (failure) => failure.spec === spec && failure.test === assertion.fullName,
      );
      if (!isKnown) unexpected.push(`${spec} › ${assertion.fullName}`);
    }
  }
  return unexpected;
}
