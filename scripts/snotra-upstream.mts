#!/usr/bin/env node
/**
 * Fork snotra: UPSTREAM.md must name every commit the fork adds on top of its
 * upstream base, and nothing else.
 *
 * The added commits are the non-merge commits of `<base>..HEAD`, the base being
 * the "Commit de base" line of UPSTREAM.md. Each one must appear in the list of
 * added commits (lines "- `<hash>` <title>") and on at least one "Commit :" line
 * of the QA; every hash of those lines must be an added commit. A commit that
 * only touches UPSTREAM.md is left out: no commit can hold its own hash, so the
 * list and the QA of a patch land in such a commit after the patch. A branch
 * without UPSTREAM.md (upstream's own branches) has nothing to check.
 *
 * Runs from .husky/pre-push, before upstream's own pre-push checks:
 *
 *   node scripts/snotra-upstream.mts
 */

import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

export interface Upstream {
  base: string;
  /** Hashes of the list of added commits, in file order. */
  listed: string[];
  /** Hashes of every "Commit :" line of the QA, in file order, repeats kept. */
  scenarioCommits: string[];
}

const UPSTREAM_FILE = 'UPSTREAM.md';
const BASE_LINE = /^(?:- )?Commit de base\s*:\s*`([0-9a-f]{40})`/m;
const LIST_LINE = /^- `([0-9a-f]{7,40})`/;
const SCENARIO_LINE = /^\s*(?:[-*>]\s*)?Commit\s*:\s*(.*?)(?:\s+—\s+Test\s*:.*)?$/;
const HASH = /`([0-9a-f]{7,40})`/g;
const NOT_ADDED = 'qui n’est pas un commit ajouté (fusion, commit amont ou hash faux)';

export function readUpstream(text: string): Upstream {
  const base = BASE_LINE.exec(text)?.[1];
  if (!base) {
    throw new Error(
      'UPSTREAM.md : ligne « Commit de base : `<sha de 40 caractères>` » introuvable',
    );
  }
  const listed: string[] = [];
  const scenarioCommits: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const listMatch = LIST_LINE.exec(line);
    if (listMatch) {
      listed.push(listMatch[1]);
      continue;
    }
    const scenarioMatch = SCENARIO_LINE.exec(line);
    if (scenarioMatch) {
      scenarioCommits.push(...[...scenarioMatch[1].matchAll(HASH)].map((match) => match[1]));
    }
  }
  return { base, listed, scenarioCommits };
}

/**
 * The added commits to check, from `git log --no-merges --format=%H --name-only`:
 * every commit except those whose only changed file is UPSTREAM.md.
 */
export function addedCommits(log: string): string[] {
  const commits: string[] = [];
  let sha: string | null = null;
  let files: string[] = [];
  const close = (): void => {
    if (sha && !(files.length === 1 && files[0] === UPSTREAM_FILE)) {
      commits.push(sha);
    }
  };
  for (const line of log.split(/\r?\n/).filter(Boolean)) {
    if (/^[0-9a-f]{40}$/.test(line)) {
      close();
      sha = line;
      files = [];
    } else {
      files.push(line);
    }
  }
  close();
  return commits;
}

/** The faults of UPSTREAM.md against the full shas of the added commits; empty when it is right. */
export function upstreamFaults(upstream: Upstream, added: string[]): string[] {
  const faults: string[] = [];
  const short = (sha: string): string => sha.slice(0, 9);
  const names = (hashes: string[], sha: string): boolean =>
    hashes.some((hash) => sha.startsWith(hash));
  const isAdded = (hash: string): boolean => added.some((sha) => sha.startsWith(hash));

  for (const sha of added) {
    if (!names(upstream.listed, sha)) {
      faults.push(`commit ajouté ${short(sha)} absent de la liste des commits ajoutés`);
    }
  }
  for (const hash of new Set(upstream.listed)) {
    if (!isAdded(hash)) {
      faults.push(`la liste des commits ajoutés cite ${hash}, ${NOT_ADDED}`);
    }
  }
  for (const sha of added) {
    if (!names(upstream.scenarioCommits, sha)) {
      faults.push(`commit ajouté ${short(sha)} absent de toute ligne « Commit : » de la QA`);
    }
  }
  for (const hash of new Set(upstream.scenarioCommits)) {
    if (!isAdded(hash)) {
      faults.push(`la QA cite ${hash}, ${NOT_ADDED}`);
    }
  }
  return faults;
}

function main(): number {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const file = resolve(root, UPSTREAM_FILE);
  if (!existsSync(file)) {
    return 0;
  }
  const upstream = readUpstream(readFileSync(file, 'utf8'));
  const log = spawnSync(
    'git',
    ['log', '--no-merges', '--format=%H', '--name-only', `${upstream.base}..HEAD`],
    { cwd: root, encoding: 'utf8' },
  );
  if (log.status !== 0) {
    console.error(
      `snotra-upstream : git log a échoué : ${(log.stderr || log.error?.message || '').trim()}`,
    );
    return 1;
  }
  const added = addedCommits(log.stdout);
  const faults = upstreamFaults(upstream, added);
  if (faults.length > 0) {
    console.error(`UPSTREAM.md ne correspond pas aux ${added.length} commits ajoutés :`);
    for (const fault of faults) {
      console.error(`  - ${fault}`);
    }
    return 1;
  }
  console.log(`UPSTREAM.md : ${added.length} commits ajoutés, tous listés et couverts par la QA.`);
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main();
}
