#!/usr/bin/env node
/**
 * Fork snotra: the nightly dry run against upstream main, without any model.
 *
 * Fetches main of upstream into refs/remotes/upstream/main, merges it with the
 * fork branch in memory (`git merge-tree --write-tree`: no worktree, nothing
 * written to a branch), and compares the files left in conflict with those of
 * the previous run, kept in a state file. A file newly in conflict is named
 * with the upstream commits that touched it since the previous run (since the
 * merge base on a first run). The same comparison follows the version of the
 * SDK `@librechat/agents` that package-lock.json pins, upstream and on the
 * branch. A report is written only when something changed; the state always is.
 *
 *   node scripts/snotra-upstream-watch.mts --upstream <url or path> --branch <ref>
 *     --state <state.json> --report-dir <directory> [--commits-per-file <n>]
 *
 * Prints the path of the report when it writes one. Nothing is pushed.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gitIn } from './snotra-upstream.mts';
import type { Git } from './snotra-upstream.mts';

export interface WatchState {
  upstream: string;
  branch: string;
  conflicts: string[];
  sdk: { upstream: string | null; branch: string | null };
}

export interface WatchOptions {
  upstream: string;
  branch: string;
  /** How many upstream commits a new conflict lists at most. */
  commitsPerFile: number;
}

export interface WatchResult {
  state: WatchState;
  /** The report, or null when nothing changed since the previous state. */
  report: string | null;
}

const UPSTREAM_REF = 'refs/remotes/upstream/main';
const SDK_PACKAGE = '@librechat/agents';
const LOCK_FILE = 'package-lock.json';
/** Default of --commits-per-file: enough to name the culprit, short enough to read. */
export const DEFAULT_COMMITS_PER_FILE = 10;

const short = (sha: string): string => sha.slice(0, 9);

function required(git: Git, args: string[]): string {
  const result = git(args);
  if (!result.ok) {
    throw new Error(`git ${args.join(' ')} a échoué : ${result.err}`);
  }
  return result.out.trim();
}

const FULL_SHA = /^[0-9a-f]{40}$/;

/** The state of the previous night, checked field by field; an unreadable one throws, named. */
export function readWatchState(text: string, path: string): WatchState {
  const refuse = (reason: string): never => {
    throw new Error(`état de la veille illisible (${path}) : ${reason}`);
  };
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    return refuse(`JSON invalide, ${error instanceof Error ? error.message : String(error)}`);
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return refuse('un objet est attendu');
  }
  const { upstream, branch, conflicts, sdk } = parsed as Record<string, unknown>;
  if (typeof upstream !== 'string' || !FULL_SHA.test(upstream)) {
    return refuse('upstream doit être un sha de 40 caractères');
  }
  if (typeof branch !== 'string' || !FULL_SHA.test(branch)) {
    return refuse('branch doit être un sha de 40 caractères');
  }
  if (!Array.isArray(conflicts) || !conflicts.every((file) => typeof file === 'string')) {
    return refuse('conflicts doit être une liste de chemins');
  }
  const versions = sdk as Record<string, unknown> | null;
  const isVersion = (value: unknown): value is string | null =>
    value === null || typeof value === 'string';
  if (
    typeof sdk !== 'object' ||
    versions === null ||
    !isVersion(versions.upstream) ||
    !isVersion(versions.branch)
  ) {
    return refuse('sdk doit porter upstream et branch, une version ou null');
  }
  return {
    upstream,
    branch,
    conflicts: [...conflicts],
    sdk: { upstream: versions.upstream, branch: versions.branch },
  };
}

/** The files a merge of `theirs` into `ours` leaves in conflict, read in memory. */
export function conflictedFiles(git: Git, ours: string, theirs: string): string[] {
  const result = git(['merge-tree', '--write-tree', '--name-only', '--no-messages', ours, theirs]);
  if (result.ok) {
    return [];
  }
  const lines = result.out.split(/\r?\n/).map((line) => line.trim());
  if (!/^[0-9a-f]{40,64}$/.test(lines[0] ?? '')) {
    throw new Error(`git merge-tree ${ours} ${theirs} a échoué : ${result.err}`);
  }
  return [...new Set(lines.slice(1).filter(Boolean))].sort();
}

/** The SDK version the lock file of `revision` pins, or null without lock or package. */
export function readSdkVersion(git: Git, revision: string): string | null {
  if (!git(['cat-file', '-e', `${revision}:${LOCK_FILE}`]).ok) {
    return null;
  }
  const parsed: unknown = JSON.parse(required(git, ['show', `${revision}:${LOCK_FILE}`]));
  const entry = (parsed as { packages?: Record<string, { version?: unknown }> }).packages?.[
    `node_modules/${SDK_PACKAGE}`
  ];
  return typeof entry?.version === 'string' ? entry.version : null;
}

function touchingCommits(
  git: Git,
  from: string,
  to: string,
  file: string,
  limit: number,
): string[] {
  const log = required(git, ['log', '--format=%H%x09%s', `${from}..${to}`, '--', file]);
  const lines = log.split(/\r?\n/).filter(Boolean);
  const shown = lines.slice(0, limit).map((line) => {
    const [sha, ...subject] = line.split('\t');
    return `  - \`${short(sha)}\` ${subject.join('\t')}`;
  });
  if (lines.length > limit) {
    shown.push(`  - … et ${lines.length - limit} autres`);
  }
  if (lines.length === 0) {
    shown.push('  - aucun commit de l’amont depuis le relevé précédent : la branche a bougé');
  }
  return shown;
}

function list(title: string, files: string[], detail?: (file: string) => string[]): string[] {
  if (files.length === 0) {
    return [];
  }
  return [
    `## ${title} (${files.length})`,
    '',
    ...files.flatMap((file) => [`- \`${file}\``, ...(detail ? detail(file) : [])]),
    '',
  ];
}

/** Runs one night: fetch, merge in memory, compare with `previous`. */
export function watch(
  git: Git,
  options: WatchOptions,
  previous: WatchState | null,
  date: string,
): WatchResult {
  required(git, ['fetch', '--quiet', options.upstream, `+refs/heads/main:${UPSTREAM_REF}`]);
  const upstream = required(git, ['rev-parse', UPSTREAM_REF]);
  const branch = required(git, ['rev-parse', `${options.branch}^{commit}`]);
  const conflicts = conflictedFiles(git, branch, upstream);
  const state: WatchState = {
    upstream,
    branch,
    conflicts,
    sdk: { upstream: readSdkVersion(git, upstream), branch: readSdkVersion(git, branch) },
  };
  const before = new Set(previous?.conflicts ?? []);
  const added = conflicts.filter((file) => !before.has(file));
  const gone = [...before].filter((file) => !conflicts.includes(file)).sort();
  const kept = conflicts.filter((file) => before.has(file));
  const sdkMoved =
    previous !== null &&
    (previous.sdk.upstream !== state.sdk.upstream || previous.sdk.branch !== state.sdk.branch);
  if (previous !== null && added.length === 0 && gone.length === 0 && !sdkMoved) {
    return { state, report: null };
  }
  const previousKnown =
    previous !== null &&
    git(['cat-file', '-e', `${previous.upstream}^{commit}`]).ok &&
    git(['merge-base', '--is-ancestor', previous.upstream, upstream]).ok;
  const from = previousKnown ? previous.upstream : required(git, ['merge-base', branch, upstream]);
  const sdkBefore = previous ? ` (avant : ${previous.sdk.upstream ?? 'inconnue'})` : '';
  const report = [
    `# Suivi de l’amont : ${date}`,
    '',
    `- Amont : \`main\` à \`${short(upstream)}\`${previous ? ` (relevé précédent : \`${short(previous.upstream)}\`)` : ' (premier relevé)'}`,
    `- Branche : \`${options.branch}\` à \`${short(branch)}\``,
    `- Fusion à sec : ${conflicts.length} fichiers en conflit${previous ? ` (avant : ${previous.conflicts.length})` : ''}`,
    `- Commits de l’amont lus depuis \`${short(from)}\`${previousKnown ? ' (relevé précédent)' : ' (base commune)'}`,
    '',
    ...list('Nouveaux fichiers en conflit', added, (file) =>
      touchingCommits(git, from, upstream, file, options.commitsPerFile),
    ),
    ...list('Plus en conflit', gone),
    ...list('Toujours en conflit', kept),
    '## SDK',
    '',
    `- \`${SDK_PACKAGE}\` : l’amont épingle ${state.sdk.upstream ?? 'inconnue'}${sdkBefore}, la branche ${state.sdk.branch ?? 'inconnue'}`,
    '',
  ].join('\n');
  return { state, report };
}

function option(args: string[], name: string): string | undefined {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
}

function main(): number {
  const args = process.argv.slice(2);
  const upstream = option(args, '--upstream');
  const branch = option(args, '--branch');
  const statePath = option(args, '--state');
  const reportDir = option(args, '--report-dir');
  const commitsPerFile = Number(option(args, '--commits-per-file') ?? DEFAULT_COMMITS_PER_FILE);
  if (!upstream || !branch || !statePath || !reportDir || !Number.isInteger(commitsPerFile)) {
    console.error(
      'usage : node scripts/snotra-upstream-watch.mts --upstream <url> --branch <ref> --state <file> --report-dir <directory> [--commits-per-file <n>]',
    );
    return 1;
  }
  const previous = existsSync(statePath)
    ? readWatchState(readFileSync(statePath, 'utf8'), statePath)
    : null;
  const git = gitIn(resolve(dirname(fileURLToPath(import.meta.url)), '..'));
  const date = new Date().toISOString().slice(0, 10);
  const result = watch(git, { upstream, branch, commitsPerFile }, previous, date);
  mkdirSync(dirname(resolve(statePath)), { recursive: true });
  writeFileSync(statePath, `${JSON.stringify(result.state, null, 2)}\n`);
  if (result.report === null) {
    console.error(
      `rien de neuf : ${result.state.conflicts.length} fichiers en conflit, comme avant.`,
    );
    return 0;
  }
  mkdirSync(reportDir, { recursive: true });
  const reportPath = join(reportDir, `suivi-amont-${date}.md`);
  writeFileSync(reportPath, result.report);
  console.log(reportPath);
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = main();
  } catch (error) {
    console.error(
      `snotra-upstream-watch : ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exitCode = 1;
  }
}
