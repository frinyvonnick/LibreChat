#!/usr/bin/env node
/**
 * Fork snotra: every commit the fork adds names its feature, and UPSTREAM.md,
 * the carnet, describes every feature with scenarios proved by tests.
 *
 * For a commit, the script reads UPSTREAM.md as that commit holds it. The base
 * ("Commit de base") must be a commit of upstream main (reachable from a
 * `refs/remotes/<remote>/main` here) and an ancestor of the checked commit.
 * The base is also the newest upstream main commit the checked commit holds:
 * an upstream merge moves it, and the image tag is read from it.
 * The added commits are those of `git log --first-parent <base>..<commit>`:
 * a branch rebuilt on a new base joins the old snotra by `git merge -s ours`,
 * so the old history becomes a second parent and is not read again, and the
 * merges of upstream main come in as second parents too. Then:
 *
 * - every added commit that is not a merge carries one line
 *   `Snotra-Feature: <slug>`; a merge carries none;
 * - every slug named by a commit has its section ("### Fonctionnalité :" with
 *   a line "Slug : <slug>"), and every section is named by a commit;
 * - every section has scenarios ("#### Scénario :"), every scenario a line
 *   "Test :" citing at least one file, and every cited file exists in the
 *   checked commit;
 * - the carnet cites no commit hash besides its base: it follows features.
 *
 *   node scripts/snotra-upstream.mts                 checks HEAD
 *   node scripts/snotra-upstream.mts --pushed-refs   checks the refs on stdin
 *
 * .husky/pre-push uses the second form with the lines git gives the hook,
 * `<local ref> <local sha> <remote ref> <remote sha>` (see pushedChecks).
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';

export interface Scenario {
  title: string;
  /** The files the "Test :" line cites; null when the scenario has no such line. */
  tests: string[] | null;
}

export interface Feature {
  title: string;
  slug: string | null;
  scenarios: Scenario[];
}

export interface Carnet {
  base: string;
  features: Feature[];
  /** Commit hashes cited anywhere but on the base line. */
  hashes: string[];
}

export interface AddedCommit {
  sha: string;
  merge: boolean;
  /** The values of its `Snotra-Feature:` lines, in message order. */
  features: string[];
}

export interface GitResult {
  ok: boolean;
  out: string;
  err: string;
}

export type Git = (args: string[]) => GitResult;

const UPSTREAM_FILE = 'UPSTREAM.md';
/** What a git command may print: package-lock.json alone passes the 1 MiB default. */
const GIT_OUTPUT_LIMIT_BYTES = 256 * 1024 * 1024;
const FORK_BRANCH = 'refs/heads/snotra';
const UPSTREAM_BRANCH = 'refs/heads/main';
const UPSTREAM_FETCH =
  'git fetch https://github.com/danny-avila/LibreChat.git main:refs/remotes/upstream/main';
// Spaces around the colon: space, tab, no-break and narrow no-break space, the same set
// the "Compute build metadata" step of snotra-image.yml reads with sed.
const BASE_LINE = /^(?:- )?Commit de base[ \t\u00a0\u202f]*:[ \t\u00a0\u202f]*`([0-9a-f]{40})`/;
const FEATURE_HEADING = /^###\s+Fonctionnalité\s*:\s*(.*?)\s*$/;
const SCENARIO_HEADING = /^####\s+Scénario\s*:\s*(.*?)\s*$/;
const OTHER_SECTION = /^#{1,3}\s/;
const SLUG_LINE = /^(?:[-*]\s*)?Slug\s*:\s*`?([^`\s]+)`?\s*$/;
const TEST_LINE = /(?:^|\s)Test\s*:\s*(.*)$/;
const LINK_TARGET = /\]\(([^)\s]+)\)/g;
const CODE_SPAN = /`([^`\s]+)`/g;
const HASH = /`([0-9a-f]{7,40})`/g;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const FEATURE_TRAILER = /^Snotra-Feature:\s*(.*?)\s*$/gm;
const FULL_SHA = /^[0-9a-f]{40}$/;
const ZERO_SHA = /^0+$/;
const REMOTE_MAIN = /^refs\/remotes\/[^/]+\/main$/;

/** A fault of UPSTREAM.md, reported as its sentence alone. */
class UpstreamError extends Error {}

const short = (sha: string): string => sha.slice(0, 9);

/** The repository paths a "Test :" line cites: link targets, and code spans holding a path. */
function citedFiles(line: string): string[] {
  const paths = [
    ...[...line.matchAll(LINK_TARGET)]
      .map((match) => match[1])
      .filter((target) => !/^[a-z]+:/i.test(target) && !target.startsWith('#')),
    ...[...line.matchAll(CODE_SPAN)].map((match) => match[1]).filter((span) => span.includes('/')),
  ].map((path) => path.replace(/#.*$/, '').replace(/^\.\//, ''));
  return [...new Set(paths.filter(Boolean))];
}

export function readCarnet(text: string): Carnet {
  let base: string | undefined;
  const features: Feature[] = [];
  const hashes: string[] = [];
  let feature: Feature | null = null;
  let scenario: Scenario | null = null;
  for (const line of text.split(/\r?\n/)) {
    const baseMatch = BASE_LINE.exec(line);
    if (baseMatch) {
      base ??= baseMatch[1];
      continue;
    }
    hashes.push(...[...line.matchAll(HASH)].map((match) => match[1]));
    const featureMatch = FEATURE_HEADING.exec(line);
    if (featureMatch) {
      feature = { title: featureMatch[1], slug: null, scenarios: [] };
      features.push(feature);
      scenario = null;
      continue;
    }
    if (OTHER_SECTION.test(line)) {
      feature = null;
      scenario = null;
      continue;
    }
    if (!feature) {
      continue;
    }
    const scenarioMatch = SCENARIO_HEADING.exec(line);
    if (scenarioMatch) {
      scenario = { title: scenarioMatch[1], tests: null };
      feature.scenarios.push(scenario);
      continue;
    }
    const slugMatch = scenario ? null : SLUG_LINE.exec(line);
    if (slugMatch) {
      feature.slug ??= slugMatch[1];
      continue;
    }
    const testMatch = scenario ? TEST_LINE.exec(line) : null;
    if (scenario && testMatch) {
      scenario.tests = [...(scenario.tests ?? []), ...citedFiles(testMatch[1])];
    }
  }
  if (!base) {
    throw new UpstreamError(
      'UPSTREAM.md : ligne « Commit de base : `<sha de 40 caractères>` » introuvable',
    );
  }
  return { base, features, hashes };
}

/** The faults the carnet holds on its own, before any commit is read; empty when it is right. */
export function carnetFaults(carnet: Carnet): string[] {
  const faults: string[] = [];
  const seen = new Set<string>();
  for (const feature of carnet.features) {
    const name = feature.slug ?? `« ${feature.title} »`;
    if (!feature.slug) {
      faults.push(`la fonctionnalité « ${feature.title} » n’a pas de ligne « Slug : <slug> »`);
    } else if (seen.has(feature.slug)) {
      faults.push(`le slug ${feature.slug} nomme deux fonctionnalités`);
      continue;
    }
    if (feature.slug) {
      seen.add(feature.slug);
    }
    if (feature.scenarios.length === 0) {
      faults.push(`la fonctionnalité ${name} n’a aucun scénario`);
    }
    for (const scenario of feature.scenarios) {
      if (!scenario.tests || scenario.tests.length === 0) {
        faults.push(
          `le scénario « ${scenario.title} » de ${name} ne cite aucun fichier de test (ligne « Test : »)`,
        );
      }
    }
  }
  for (const hash of new Set(carnet.hashes)) {
    faults.push(`le carnet cite le hash ${hash} : il suit des fonctionnalités, plus des commits`);
  }
  return faults;
}

/**
 * The added commits, from
 * `git log --first-parent --format=%H%x00%P%x00%B%x1e <base>..<commit>`.
 */
export function readAddedCommits(log: string): AddedCommit[] {
  return log
    .split('\x1e')
    .map((record) => record.replace(/^\s+/, ''))
    .filter(Boolean)
    .map((record) => {
      const [sha, parents = '', body = ''] = record.split('\0');
      return {
        sha,
        merge: parents.trim().split(/\s+/).length > 1,
        features: [...body.matchAll(FEATURE_TRAILER)].map((match) => match[1]),
      };
    });
}

/** The faults of the added commits against the carnet; empty when they agree. */
export function featureFaults(
  carnet: Carnet,
  added: AddedCommit[],
  exists: (path: string) => boolean,
): string[] {
  if (added.length === 0) {
    return [
      'aucun commit ajouté depuis la base : la base doit être le commit de main de l’amont où la branche part',
    ];
  }
  const faults: string[] = [];
  const sections = new Set(carnet.features.map((feature) => feature.slug).filter(Boolean));
  const named = new Map<string, string>();
  for (const commit of added) {
    if (commit.merge) {
      if (commit.features.length > 0) {
        faults.push(
          `la fusion ${short(commit.sha)} porte une ligne Snotra-Feature : une fusion ne change rien à elle seule`,
        );
      }
      continue;
    }
    if (commit.features.length === 0) {
      faults.push(`commit ajouté ${short(commit.sha)} sans ligne « Snotra-Feature: <slug> »`);
      continue;
    }
    if (commit.features.length > 1) {
      faults.push(
        `commit ajouté ${short(commit.sha)} avec plusieurs lignes Snotra-Feature (${commit.features.join(', ')}) : une seule fonctionnalité par commit`,
      );
    }
    for (const slug of commit.features) {
      if (!SLUG.test(slug)) {
        faults.push(
          `commit ajouté ${short(commit.sha)} : « ${slug} » n’est pas un slug (minuscules, chiffres, tirets)`,
        );
      } else if (!named.has(slug)) {
        named.set(slug, commit.sha);
      }
    }
  }
  for (const [slug, sha] of named) {
    if (!sections.has(slug)) {
      faults.push(
        `la fonctionnalité ${slug} (commit ${short(sha)}) n’a pas de section dans le carnet`,
      );
    }
  }
  for (const feature of carnet.features) {
    if (feature.slug && !named.has(feature.slug)) {
      faults.push(`la section ${feature.slug} n’est nommée par aucun commit ajouté`);
    }
  }
  for (const feature of carnet.features) {
    for (const scenario of feature.scenarios) {
      for (const path of scenario.tests ?? []) {
        if (!exists(path)) {
          faults.push(
            `le scénario « ${scenario.title} » de ${feature.slug ?? feature.title} cite ${path}, absent du commit`,
          );
        }
      }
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
  let carnet: Carnet;
  try {
    carnet = readCarnet(file.out);
  } catch (error) {
    if (error instanceof UpstreamError) {
      return [error.message];
    }
    throw error;
  }
  const mains = git([
    'for-each-ref',
    '--contains',
    carnet.base,
    '--format=%(refname)',
    'refs/remotes',
  ]);
  const remoteMains = mains.ok
    ? mains.out
        .split(/\r?\n/)
        .map((ref) => ref.trim())
        .filter((ref) => REMOTE_MAIN.test(ref))
    : [];
  if (remoteMains.length === 0) {
    return [
      `la base ${short(carnet.base)} n’est sur aucune branche main d’un dépôt distant : ${UPSTREAM_FETCH}`,
    ];
  }
  if (!git(['merge-base', '--is-ancestor', carnet.base, sha]).ok) {
    return [`la base ${short(carnet.base)} n’est pas un ancêtre du commit ${short(sha)}`];
  }
  // The base names the newest upstream commit the branch holds: the image tag
  // is read from it, and an upstream merge moves it.
  for (const ref of remoteMains) {
    const newest = git(['merge-base', sha, ref]).out.trim();
    if (newest && newest !== carnet.base) {
      return [
        `la branche contient ${short(newest)} de ${ref}, plus récent que la base ${short(carnet.base)} : la base est le dernier commit de main de l’amont fusionné`,
      ];
    }
  }
  const log = git([
    'log',
    '--first-parent',
    '--format=%H%x00%P%x00%B%x1e',
    `${carnet.base}..${sha}`,
  ]);
  if (!log.ok) {
    return [`git log ${short(carnet.base)}..${short(sha)} a échoué : ${log.err}`];
  }
  const tree = git(['ls-tree', '-r', '--name-only', '-z', sha]);
  if (!tree.ok) {
    return [`git ls-tree ${short(sha)} a échoué : ${tree.err}`];
  }
  const files = new Set(tree.out.split('\0'));
  return [
    ...carnetFaults(carnet),
    ...featureFaults(carnet, readAddedCommits(log.out), (path) => files.has(path)),
  ];
}

export function gitIn(root: string): Git {
  return (args) => {
    const result = spawnSync('git', args, {
      cwd: root,
      encoding: 'utf8',
      maxBuffer: GIT_OUTPUT_LIMIT_BYTES,
    });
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
 * the remote ref says where the push lands. A fork commit is one that holds
 * UPSTREAM.md, which upstream never has.
 *
 * - Deleting snotra, or creating it (what follows a deletion), is refused.
 * - A push to snotra is always checked, and must move the remote snotra
 *   forward: the remote commit must be an ancestor of the pushed one. A branch
 *   rebuilt on a new base passes once it has merged the old snotra with
 *   `-s ours`; a rebase or a forced push, which would drop pushed commits, does
 *   not.
 * - A fork commit pushed to main is refused.
 * - A fork commit pushed to another branch is checked.
 * - Deletions, tags and upstream commits on other branches have nothing to check.
 */
export function pushedChecks(input: string, git: Git): PushedChecks {
  const commits: string[] = [];
  const faults: string[] = [];
  for (const line of input.split(/\r?\n/)) {
    const [, localSha, remoteRef, remoteSha] = line.trim().split(/\s+/);
    if (!remoteRef?.startsWith('refs/heads/') || !localSha || !FULL_SHA.test(localSha)) {
      continue;
    }
    if (ZERO_SHA.test(localSha)) {
      if (remoteRef === FORK_BRANCH) {
        faults.push(
          'la suppression de snotra est refusée : des commits déjà poussés seraient perdus',
        );
      }
      continue;
    }
    const isFork = git(['cat-file', '-e', `${localSha}:${UPSTREAM_FILE}`]).ok;
    if (remoteRef === FORK_BRANCH) {
      commits.push(localSha);
      if (remoteSha && ZERO_SHA.test(remoteSha)) {
        // snotra exists on the fork: a push that creates it follows a deletion,
        // which would have dropped the commits already pushed.
        faults.push(
          'le push crée snotra sur le fork : snotra y existe déjà, une création cache une suppression. git fetch origin snotra, puis pousser une avance',
        );
      } else if (remoteSha && FULL_SHA.test(remoteSha)) {
        if (!git(['cat-file', '-e', `${remoteSha}^{commit}`]).ok) {
          faults.push(
            `le commit ${short(remoteSha)} de snotra sur le fork est absent ici : git fetch origin snotra, puis relancer le push`,
          );
        } else if (!git(['merge-base', '--is-ancestor', remoteSha, localSha]).ok) {
          faults.push(
            `le push vers snotra n’est pas une avance de ${short(remoteSha)} : des commits déjà poussés seraient perdus. Une branche refaite rejoint snotra par git merge -s ours snotra, jamais par un rebase ni un push en force`,
          );
        }
      }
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
