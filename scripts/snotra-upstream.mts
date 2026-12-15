#!/usr/bin/env node
/**
 * Fork snotra: UPSTREAM.md must name every commit the fork adds on top of its
 * upstream base, and nothing else.
 *
 * For a commit, the script reads UPSTREAM.md as that commit holds it. The base
 * must be the commit of the upstream tag the file names ("Version d'origine").
 * The added commits are the non-merge commits of `<base>..<commit>`, less those
 * that only touch UPSTREAM.md: no commit can hold its own hash, so the list
 * line and the scenarios of a patch land in such a commit after the patch.
 * Each added commit must appear in the list (lines "- `<hash>` <title>") and on
 * at least one "Commit :" line of the QA; every hash of those lines must be an
 * added commit; a branch that adds nothing is refused. A fork commit without
 * UPSTREAM.md is refused.
 *
 *   node scripts/snotra-upstream.mts                 checks HEAD
 *   node scripts/snotra-upstream.mts --pushed-refs   checks the refs on stdin
 *
 * .husky/pre-push uses the second form with the lines git gives the hook,
 * `<local ref> <local sha> <remote ref> <remote sha>` (see pushedChecks): every
 * commit pushed to a fork branch is checked, a rebased snotra and a fork
 * commit pushed to main are refused. The base must also be an ancestor of the
 * checked commit.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';

export interface Upstream {
  version: string;
  base: string;
  /** Hashes of the list of added commits, in file order. */
  listed: string[];
  /** Hashes of every "Commit :" line of the QA, in file order, repeats kept. */
  scenarioCommits: string[];
}

export interface GitResult {
  ok: boolean;
  out: string;
  err: string;
}

export type Git = (args: string[]) => GitResult;

const UPSTREAM_FILE = 'UPSTREAM.md';
/** The fork commit that brought this check: a branch that holds it is a fork branch. */
export const FORK_CHECK_COMMIT = '3b8d2600dc85b48d0ff687038fb76a2863ca1540';
const FORK_BRANCH = 'refs/heads/snotra';
const UPSTREAM_BRANCH = 'refs/heads/main';
const UPSTREAM_REPOSITORY = 'https://github.com/danny-avila/LibreChat.git';
const VERSION_LINE = /^(?:- )?Version d['’]origine\s*:\s*`(v\d+\.\d+\.\d+)`/m;
const BASE_LINE = /^(?:- )?Commit de base\s*:\s*`([0-9a-f]{40})`/m;
const LIST_LINE = /^- `([0-9a-f]{7,40})`/;
const SCENARIO_LINE = /^\s*(?:[-*>]\s*)?Commit\s*:\s*(.*?)(?:\s+—\s+Test\s*:.*)?$/;
const HASH = /`([0-9a-f]{7,40})`/g;
const FULL_SHA = /^[0-9a-f]{40}$/;
const ZERO_SHA = /^0+$/;
const NOT_ADDED = 'qui n’est pas un commit ajouté (fusion, commit amont ou hash faux)';

/** A fault of UPSTREAM.md, reported as its sentence alone. */
class UpstreamError extends Error {}

const short = (sha: string): string => sha.slice(0, 9);

export function readUpstream(text: string): Upstream {
  const version = VERSION_LINE.exec(text)?.[1];
  if (!version) {
    throw new UpstreamError('UPSTREAM.md : ligne « Version d’origine : `vX.Y.Z` » introuvable');
  }
  const base = BASE_LINE.exec(text)?.[1];
  if (!base) {
    throw new UpstreamError(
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
  return { version, base, listed, scenarioCommits };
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
    if (FULL_SHA.test(line)) {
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
  if (added.length === 0) {
    return ['aucun commit ajouté depuis la base : la base doit être le commit du tag d’origine'];
  }
  const faults: string[] = [];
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

/** The faults of the commit `sha` against its own UPSTREAM.md; empty when it is right. */
export function commitFaults(sha: string, git: Git): string[] {
  const file = git(['show', `${sha}:${UPSTREAM_FILE}`]);
  if (!file.ok) {
    return [`UPSTREAM.md absent du commit ${short(sha)} : le fork doit garder ce fichier`];
  }
  let upstream: Upstream;
  try {
    upstream = readUpstream(file.out);
  } catch (error) {
    if (error instanceof UpstreamError) {
      return [error.message];
    }
    throw error;
  }
  const tag = git(['rev-parse', '--verify', '--quiet', `${upstream.version}^{commit}`]);
  if (!tag.ok) {
    return [
      `tag ${upstream.version} absent de ce dépôt : git fetch ${UPSTREAM_REPOSITORY} tag ${upstream.version}`,
    ];
  }
  if (tag.out.trim() !== upstream.base) {
    return [
      `la base ${short(upstream.base)} n’est pas le commit du tag ${upstream.version} (${short(tag.out.trim())})`,
    ];
  }
  if (!git(['merge-base', '--is-ancestor', upstream.base, sha]).ok) {
    return [`la base ${short(upstream.base)} n’est pas un ancêtre du commit ${short(sha)}`];
  }
  const log = git(['log', '--no-merges', '--format=%H', '--name-only', `${upstream.base}..${sha}`]);
  if (!log.ok) {
    return [`git log ${short(upstream.base)}..${short(sha)} a échoué : ${log.err}`];
  }
  return upstreamFaults(upstream, addedCommits(log.out));
}

export function gitIn(root: string): Git {
  return (args) => {
    const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
    return {
      ok: result.status === 0,
      out: result.stdout ?? '',
      err: (result.stderr || result.error?.message || `exited with ${result.status}`).trim(),
    };
  };
}

export interface PushedChecks {
  /** The commits to check against their own UPSTREAM.md. */
  commits: string[];
  /** Pushes refused outright, one sentence each. */
  faults: string[];
}

/**
 * Sorts the lines git gives the pre-push hook. A line counts by its remote ref
 * and its local sha: git writes the local ref as given (`HEAD`, a sha), so only
 * the remote ref says where the push lands. A commit pushed to a branch that
 * holds `forkCommit` is checked. A push to snotra without it (a rebased fork)
 * and a fork commit pushed to main are refused. Deletions, tags and upstream
 * commits on other branches have nothing to check.
 */
export function pushedChecks(
  input: string,
  git: Git,
  forkCommit: string = FORK_CHECK_COMMIT,
): PushedChecks {
  const commits: string[] = [];
  const faults: string[] = [];
  for (const line of input.split(/\r?\n/)) {
    const [, localSha, remoteRef] = line.trim().split(/\s+/);
    if (!remoteRef?.startsWith('refs/heads/') || !localSha || !FULL_SHA.test(localSha)) {
      continue;
    }
    if (ZERO_SHA.test(localSha)) {
      continue;
    }
    const isFork = git(['merge-base', '--is-ancestor', forkCommit, localSha]).ok;
    if (remoteRef === FORK_BRANCH && !isFork) {
      faults.push(
        `le commit ${short(localSha)} poussé vers snotra ne contient pas le commit du fork ${short(forkCommit)} : un rebase est interdit, fusionner`,
      );
    } else if (remoteRef === UPSTREAM_BRANCH && isFork) {
      faults.push(
        `le commit ${short(localSha)} du fork est poussé vers main : main reste la copie de l’origine`,
      );
    } else if (isFork) {
      commits.push(localSha);
    }
  }
  return { commits: [...new Set(commits)], faults };
}

function main(): number {
  const git = gitIn(resolve(dirname(fileURLToPath(import.meta.url)), '..'));
  let commits: string[];
  let failed = false;
  if (process.argv.includes('--pushed-refs')) {
    const pushed = pushedChecks(readFileSync(0, 'utf8'), git);
    for (const fault of pushed.faults) {
      failed = true;
      console.error(`push refusé : ${fault}`);
    }
    commits = pushed.commits;
  } else {
    const head = git(['rev-parse', 'HEAD']);
    if (!head.ok) {
      console.error(`snotra-upstream : git rev-parse HEAD a échoué : ${head.err}`);
      return 1;
    }
    commits = [head.out.trim()];
  }
  for (const sha of commits) {
    const faults = commitFaults(sha, git);
    if (faults.length > 0) {
      failed = true;
      console.error(`UPSTREAM.md du commit ${short(sha)} :`);
      for (const fault of faults) {
        console.error(`  - ${fault}`);
      }
    } else {
      console.log(`UPSTREAM.md du commit ${short(sha)} : à jour.`);
    }
  }
  return failed ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = main();
  } catch (error) {
    console.error(`snotra-upstream : ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
