/**
 * Fork (snotra) windows-known-failures: runs jest in a workspace and fails only on a failure that
 * `WINDOWS_KNOWN_FAILURES` does not name. For the agents' local runs on Windows.
 *
 *   node scripts/snotra/jestKnownFailures.mts packages/api --coverage=false src/agents/hitl
 */

import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { unexpectedFailures, type JestReport } from './windowsKnownFailures.mts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const [workspace, ...jestArguments] = process.argv.slice(2);
if (!workspace) {
  console.error('usage: node scripts/snotra/jestKnownFailures.mts <workspace> [jest arguments]');
  process.exit(2);
}

const workspaceDirectory = resolve(ROOT, workspace);
const jestBin = createRequire(join(workspaceDirectory, 'package.json')).resolve('jest/bin/jest');
const outputDirectory = mkdtempSync(join(tmpdir(), 'snotra-jest-'));
const outputFile = join(outputDirectory, 'report.json');
try {
  spawnSync(process.execPath, [jestBin, '--json', `--outputFile=${outputFile}`, ...jestArguments], {
    cwd: workspaceDirectory,
    stdio: 'inherit',
  });
  let report: JestReport | undefined;
  try {
    report = JSON.parse(readFileSync(outputFile, 'utf8')) as JestReport;
  } catch {
    console.error('jest wrote no report: nothing can be checked');
    process.exitCode = 1;
  }
  if (report) {
    const unexpected = unexpectedFailures(report, ROOT, process.platform);
    const failedCount = report.testResults.reduce(
      (count, file) => count + file.assertionResults.filter((a) => a.status === 'failed').length,
      0,
    );
    const unexpectedTests = unexpected.filter((line) => !line.endsWith('(the spec did not run)'));
    const ignored = failedCount - unexpectedTests.length;
    if (ignored > 0) {
      console.log(
        `${ignored} known Windows failure(s) ignored (scripts/snotra/windowsKnownFailures.mts)`,
      );
    }
    if (unexpected.length > 0) {
      console.error(`unexpected failure(s):\n${unexpected.join('\n')}`);
      process.exitCode = 1;
    }
  }
} finally {
  rmSync(outputDirectory, { recursive: true, force: true });
}
