import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  addedCommits,
  commitFaults,
  FORK_CHECK_COMMIT,
  forkBranchCommits,
  readUpstream,
  upstreamFaults,
} from './snotra-upstream.mts';
import type { Git } from './snotra-upstream.mts';

const BASE = 'd4e85d2205c78413ee27d631d7e3b7313556f21d';
const HEAD = 'eeeeeeeee0000000000000000000000000000000';
const ADDED = [
  '81cded98e0000000000000000000000000000000',
  '6f73421bb0000000000000000000000000000000',
];

const upstream = (
  qaLines: string[] = ['Commit : `81cded98e` — Test : x', 'Commit : `6f73421bb` — Test : aucun'],
  listLines: string[] = ['- `81cded98e` a', '- `6f73421bb` b'],
  header: string[] = ['- Version d’origine : `v0.8.9`', `- Commit de base : \`${BASE}\``],
): string =>
  [
    '# UPSTREAM',
    '',
    ...header,
    '',
    '## Les commits ajoutés',
    '',
    ...listLines,
    '',
    '## QA',
    '',
    ...qaLines,
  ].join('\n');

/** A git that answers from a table keyed by its arguments, and fails on anything else. */
const fakeGit =
  (answers: Record<string, string>): Git =>
  (args) => {
    const key = args.join(' ');
    return key in answers
      ? { ok: true, out: answers[key], err: '' }
      : { ok: false, out: '', err: `fatal: no answer for ${key}` };
  };

const repository = (
  file: string | null,
  overrides: Record<string, string | undefined> = {},
): Git => {
  const answers: Record<string, string> = {
    [`rev-parse --verify --quiet v0.8.9^{commit}`]: BASE,
    [`log --no-merges --format=%H --name-only ${BASE}..${HEAD}`]: ADDED.map(
      (sha) => `${sha}\n\nsrc/a.ts\n`,
    ).join('\n'),
  };
  if (file !== null) {
    answers[`show ${HEAD}:UPSTREAM.md`] = file;
  }
  for (const [key, value] of Object.entries(overrides)) {
    if (value === undefined) {
      delete answers[key];
    } else {
      answers[key] = value;
    }
  }
  return fakeGit(answers);
};

test('reads the version, the base, the listed commits and the commits each scenario names', () => {
  const read = readUpstream(
    upstream([
      'Commit : `81cded98e` — Test : `a.spec.ts`',
      'Commit : `81cded98e`, `6f73421bb` — Test : aucun',
    ]),
  );
  assert.equal(read.version, 'v0.8.9');
  assert.equal(read.base, BASE);
  assert.deepEqual(read.listed, ['81cded98e', '6f73421bb']);
  assert.deepEqual(read.scenarioCommits, ['81cded98e', '81cded98e', '6f73421bb']);
});

test('finds nothing wrong when every added commit is listed and answers a scenario', () => {
  assert.deepEqual(upstreamFaults(readUpstream(upstream()), ADDED), []);
});

test('refuses an added commit that no scenario names', () => {
  const read = readUpstream(upstream(['Commit : `81cded98e` — Test : x']));
  assert.deepEqual(upstreamFaults(read, ADDED), [
    'commit ajouté 6f73421bb absent de toute ligne « Commit : » de la QA',
  ]);
});

test('refuses a scenario commit that is not an added commit', () => {
  const read = readUpstream(
    upstream(['Commit : `81cded98e`, `f4ec028d5` — Test : x', 'Commit : `6f73421bb` — Test : x']),
  );
  assert.deepEqual(upstreamFaults(read, ADDED), [
    'la QA cite f4ec028d5, qui n’est pas un commit ajouté (fusion, commit amont ou hash faux)',
  ]);
});

test('refuses a list that misses an added commit or names another one', () => {
  const read = readUpstream(upstream(undefined, ['- `81cded98e` a', '- `0123456789` c']));
  assert.deepEqual(upstreamFaults(read, ADDED), [
    'commit ajouté 6f73421bb absent de la liste des commits ajoutés',
    'la liste des commits ajoutés cite 0123456789, qui n’est pas un commit ajouté (fusion, commit amont ou hash faux)',
  ]);
});

test('refuses a branch that adds no commit, the sign of a base moved over the fork', () => {
  assert.deepEqual(upstreamFaults(readUpstream(upstream([], [])), []), [
    'aucun commit ajouté depuis la base : la base doit être le commit du tag d’origine',
  ]);
});

test('leaves out the commits that only touch UPSTREAM.md, which cannot name themselves', () => {
  const log = [
    'aaaaaaaaa0000000000000000000000000000000',
    'UPSTREAM.md',
    '',
    'bbbbbbbbb0000000000000000000000000000000',
    'UPSTREAM.md',
    'scripts/x.mts',
    '',
    'ccccccccc0000000000000000000000000000000',
    '',
  ].join('\n');
  assert.deepEqual(addedCommits(log), [
    'bbbbbbbbb0000000000000000000000000000000',
    'ccccccccc0000000000000000000000000000000',
  ]);
});

test('checks a pushed commit against the UPSTREAM.md of that commit', () => {
  assert.deepEqual(commitFaults(HEAD, repository(upstream())), []);
});

test('refuses a fork commit without UPSTREAM.md', () => {
  assert.deepEqual(commitFaults(HEAD, repository(null)), [
    `UPSTREAM.md absent du commit eeeeeeeee : le fork doit garder ce fichier`,
  ]);
});

test('refuses an UPSTREAM.md without version or base, in one sentence', () => {
  assert.deepEqual(commitFaults(HEAD, repository('')), [
    'UPSTREAM.md : ligne « Version d’origine : `vX.Y.Z` » introuvable',
  ]);
  assert.deepEqual(
    commitFaults(
      HEAD,
      repository(upstream(undefined, undefined, ['- Version d’origine : `v0.8.9`'])),
    ),
    ['UPSTREAM.md : ligne « Commit de base : `<sha de 40 caractères>` » introuvable'],
  );
});

test('refuses a base that is not the commit of the upstream tag', () => {
  const moved = 'fffffffff0000000000000000000000000000000';
  const file = upstream(undefined, undefined, [
    '- Version d’origine : `v0.8.9`',
    `- Commit de base : \`${moved}\``,
  ]);
  assert.deepEqual(
    commitFaults(
      HEAD,
      repository(file, {
        [`log --no-merges --format=%H --name-only ${moved}..${HEAD}`]: `${ADDED[0]}\n\nsrc/a.ts\n\n${ADDED[1]}\n\nsrc/b.ts\n`,
      }),
    ),
    [`la base fffffffff n’est pas le commit du tag v0.8.9 (d4e85d220)`],
  );
});

test('asks to fetch the upstream tag when it is missing here', () => {
  assert.deepEqual(
    commitFaults(
      HEAD,
      repository(upstream(), { [`rev-parse --verify --quiet v0.8.9^{commit}`]: undefined }),
    ),
    [
      'tag v0.8.9 absent de ce dépôt : git fetch https://github.com/danny-avila/LibreChat.git tag v0.8.9',
    ],
  );
});

test('checks the pushed fork branches only: no deletion, no tag, no upstream branch', () => {
  const fork = 'aaaaaaaaa0000000000000000000000000000000';
  const forkWithoutScript = 'ccccccccc0000000000000000000000000000000';
  const upstreamBranch = 'bbbbbbbbb0000000000000000000000000000000';
  const zero = '0000000000000000000000000000000000000000';
  const input = [
    `refs/heads/snotra ${fork} refs/heads/snotra ${zero}`,
    `HEAD ${forkWithoutScript} refs/heads/snotra ${zero}`,
    `${fork} ${fork} refs/heads/other ${zero}`,
    `(delete) ${zero} refs/heads/old ${fork}`,
    `refs/tags/v0.9.0 ${upstreamBranch} refs/tags/v0.9.0 ${zero}`,
    `refs/heads/main ${upstreamBranch} refs/heads/main ${zero}`,
    '',
  ].join('\n');
  const git = fakeGit({
    [`merge-base --is-ancestor ${FORK_CHECK_COMMIT} ${fork}`]: '',
    [`merge-base --is-ancestor ${FORK_CHECK_COMMIT} ${forkWithoutScript}`]: '',
  });
  assert.deepEqual(forkBranchCommits(input, git), [fork, forkWithoutScript]);
});
