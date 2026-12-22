import { after, test } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  carnetFaults,
  commitFaults,
  featureFaults,
  gitIn,
  pushedChecks,
  readAddedCommits,
  readCarnet,
} from './snotra-upstream.mts';
import type { AddedCommit, Git } from './snotra-upstream.mts';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const BASE = 'f445c04b73675af84b80c66b4fa9c62a919620a8';
const ZERO = '0000000000000000000000000000000000000000';

const scenario = (title: string, testLine: string | null): string[] => [
  `#### Scénario : ${title}`,
  '',
  '- Étant donné x',
  '- Quand y',
  '- Alors z',
  '',
  ...(testLine === null ? [] : [testLine, '']),
];

const section = (slug: string | null, scenarios: string[][]): string[] => [
  `### Fonctionnalité : ${slug ?? 'sans slug'}`,
  '',
  ...(slug === null ? [] : [`Slug : ${slug}`, '']),
  ...scenarios.flat(),
];

const carnet = (
  sections: string[][] = [
    section('goal', [scenario('a', 'Test : [`api/goal.spec.ts`](api/goal.spec.ts) (« a »)')]),
  ],
  header: string[] = [`- Commit de base : \`${BASE}\``],
): string =>
  [
    '# UPSTREAM',
    '',
    '## 1. D’où on part',
    '',
    ...header,
    '',
    '## 3. Les fonctionnalités',
    '',
    ...sections.flat(),
  ].join('\n');

const commitOf = (sha: string, features: string[], merge = false): AddedCommit => ({
  sha,
  merge,
  features,
});

const A = 'aaaaaaaaa0000000000000000000000000000000';
const B = 'bbbbbbbbb0000000000000000000000000000000';
const M = 'ccccccccc0000000000000000000000000000000';

test('reads the base, each feature with its slug, its scenarios and the files their tests cite', () => {
  const read = readCarnet(
    carnet([
      section('goal', [
        scenario(
          'a',
          'Test : [`api/goal.spec.ts`](api/goal.spec.ts) (« a ») ; [`client/x.spec.tsx`](./client/x.spec.tsx#L3)',
        ),
        scenario('b', '- Test : `packages/api/src/snotra/goal.spec.ts` (« b »), `readGoal`'),
      ]),
      section('image', [scenario('c', null)]),
    ]),
  );
  assert.equal(read.base, BASE);
  assert.deepEqual(read.features, [
    {
      title: 'goal',
      slug: 'goal',
      scenarios: [
        { title: 'a', tests: ['api/goal.spec.ts', 'client/x.spec.tsx'] },
        { title: 'b', tests: ['packages/api/src/snotra/goal.spec.ts'] },
      ],
    },
    { title: 'image', slug: 'image', scenarios: [{ title: 'c', tests: null }] },
  ]);
  assert.deepEqual(read.hashes, []);
});

test('refuses a carnet without its base line, in one sentence', () => {
  assert.throws(
    () => readCarnet(carnet(undefined, [])),
    /^Error: UPSTREAM.md : ligne « Commit de base : `<sha de 40 caractères>` » introuvable$/,
  );
});

test('finds nothing wrong in a carnet whose every feature has a slug, scenarios and tests', () => {
  assert.deepEqual(carnetFaults(readCarnet(carnet())), []);
});

test('refuses a feature without slug, a slug twice, a feature without scenario, a scenario without test', () => {
  const read = readCarnet(
    carnet([
      section(null, [scenario('a', 'Test : `x/a.spec.ts`')]),
      section('goal', [scenario('a', 'Test : `x/a.spec.ts`')]),
      section('goal', [scenario('b', 'Test : `x/b.spec.ts`')]),
      section('empty', []),
      section('hole', [scenario('no line', null), scenario('aucun', 'Test : aucun')]),
    ]),
  );
  assert.deepEqual(carnetFaults(read), [
    'la fonctionnalité « sans slug » n’a pas de ligne « Slug : <slug> »',
    'le slug goal nomme deux fonctionnalités',
    'la fonctionnalité empty n’a aucun scénario',
    'le scénario « no line » de hole ne cite aucun fichier de test (ligne « Test : »)',
    'le scénario « aucun » de hole ne cite aucun fichier de test (ligne « Test : »)',
  ]);
});

test('refuses a commit hash in the carnet: it follows features, not commits', () => {
  const read = readCarnet(
    carnet([section('goal', [scenario('a', 'Commit : `6f73421bb` — Test : `api/goal.spec.ts`')])]),
  );
  assert.deepEqual(read.hashes, ['6f73421bb']);
  assert.deepEqual(carnetFaults(read), [
    'le carnet cite le hash 6f73421bb : il suit des fonctionnalités, plus des commits',
  ]);
});

test('reads the first-parent commits, their merges and their Snotra-Feature lines', () => {
  const log = [
    `${M}\0${A} ${B}\0Merge branch 'snotra'\n\nwhy\n\x1e`,
    `${A}\0${BASE}\0feat(snotra): a\n\nbody\n\nSnotra-Feature: goal\nCo-Authored-By: X <x@y>\n\x1e`,
    `${B}\0${BASE}\0fix: b\n\x1e\n`,
  ].join('\n');
  assert.deepEqual(readAddedCommits(log), [
    commitOf(M, [], true),
    commitOf(A, ['goal']),
    commitOf(B, []),
  ]);
});

const exists =
  (...paths: string[]) =>
  (path: string): boolean =>
    paths.includes(path);

test('finds nothing wrong when each commit names a feature of the carnet whose tests exist', () => {
  const read = readCarnet(carnet());
  assert.deepEqual(
    featureFaults(read, [commitOf(M, [], true), commitOf(A, ['goal'])], exists('api/goal.spec.ts')),
    [],
  );
});

test('refuses a commit without feature, with two, with a bad slug, and a merge that names one', () => {
  const read = readCarnet(carnet());
  assert.deepEqual(
    featureFaults(
      read,
      [
        commitOf(A, []),
        commitOf(B, ['goal', 'image']),
        commitOf('ddddddddd0000000000000000000000000000000', ['Goal Bad']),
        commitOf(M, ['goal'], true),
        commitOf('eeeeeeeee0000000000000000000000000000000', ['goal']),
      ],
      exists('api/goal.spec.ts'),
    ),
    [
      'commit ajouté aaaaaaaaa sans ligne « Snotra-Feature: <slug> »',
      'commit ajouté bbbbbbbbb avec plusieurs lignes Snotra-Feature (goal, image) : une seule fonctionnalité par commit',
      'commit ajouté ddddddddd : « Goal Bad » n’est pas un slug (minuscules, chiffres, tirets)',
      'la fusion ccccccccc porte une ligne Snotra-Feature : une fusion ne change rien à elle seule',
      'la fonctionnalité image (commit bbbbbbbbb) n’a pas de section dans le carnet',
    ],
  );
});

test('refuses a carnet section that no added commit names, and a cited test absent from the commit', () => {
  const read = readCarnet(
    carnet([
      section('goal', [scenario('a', 'Test : `api/goal.spec.ts`, `api/gone.spec.ts`')]),
      section('retired', [scenario('b', 'Test : `api/goal.spec.ts`')]),
    ]),
  );
  assert.deepEqual(featureFaults(read, [commitOf(A, ['goal'])], exists('api/goal.spec.ts')), [
    'la section retired n’est nommée par aucun commit ajouté',
    'le scénario « a » de goal cite api/gone.spec.ts, absent du commit',
  ]);
});

test('refuses a branch that adds no commit, the sign of a base moved over the fork', () => {
  assert.deepEqual(featureFaults(readCarnet(carnet([])), [], exists()), [
    'aucun commit ajouté depuis la base : la base doit être le commit de main de l’amont où la branche part',
  ]);
});

/** A git that answers from a table keyed by its arguments, and fails on anything else. */
const fakeGit =
  (answers: Record<string, string>): Git =>
  (args) => {
    const key = args.join(' ');
    return key in answers
      ? { ok: true, out: answers[key], err: '' }
      : { ok: false, out: '', err: `fatal: no answer for ${key}` };
  };

test('refuses a fork commit without UPSTREAM.md, and an UPSTREAM.md without base', () => {
  assert.deepEqual(commitFaults(A, fakeGit({})), [
    'UPSTREAM.md absent du commit aaaaaaaaa : le fork doit garder ce fichier',
  ]);
  assert.deepEqual(commitFaults(A, fakeGit({ [`show ${A}:UPSTREAM.md`]: carnet([], []) })), [
    'UPSTREAM.md : ligne « Commit de base : `<sha de 40 caractères>` » introuvable',
  ]);
});

test('checks the pushed fork branches only: no deletion, no tag, no upstream branch', () => {
  const fork = 'aaaaaaaaa0000000000000000000000000000000';
  const upstreamCommit = 'bbbbbbbbb0000000000000000000000000000000';
  const input = [
    `refs/heads/snotra-next ${fork} refs/heads/snotra-next ${ZERO}`,
    `${fork} ${fork} refs/heads/other ${ZERO}`,
    `(delete) ${ZERO} refs/heads/old ${fork}`,
    `refs/tags/v0.9.0 ${upstreamCommit} refs/tags/v0.9.0 ${ZERO}`,
    `refs/heads/main ${upstreamCommit} refs/heads/main ${ZERO}`,
    `refs/heads/up ${upstreamCommit} refs/heads/up ${ZERO}`,
    '',
  ].join('\n');
  const git = fakeGit({ [`cat-file -e ${fork}:UPSTREAM.md`]: '' });
  assert.deepEqual(pushedChecks(input, git), { commits: [fork], faults: [] });
});

/** A throwaway repository: an upstream main, the old snotra on v0, and a branch rebuilt on v1. */
function realRepository(): {
  root: string;
  git: Git;
  run: (args: string[]) => string;
  commit: (message: string, files: Record<string, string>) => string;
  upstreamOld: string;
  upstreamNew: string;
  oldSnotra: string;
  rebuilt: string;
  carnetText: string;
} {
  const root = mkdtempSync(join(tmpdir(), 'snotra-upstream-'));
  after(() => rmSync(root, { recursive: true, force: true }));
  const git = gitIn(root);
  const run = (args: string[]): string => {
    const result = git(args);
    assert.ok(result.ok, `git ${args.join(' ')}: ${result.err}`);
    return result.out.trim();
  };
  run(['init', '-q', '-b', 'main']);
  run(['config', 'user.name', 'Test']);
  run(['config', 'user.email', 'test@example.invalid']);
  run(['config', 'commit.gpgsign', 'false']);
  const commit = (message: string, files: Record<string, string>): string => {
    for (const [name, content] of Object.entries(files)) {
      mkdirSync(dirname(join(root, name)), { recursive: true });
      writeFileSync(join(root, name), content);
      run(['add', name]);
    }
    run(['commit', '-q', '--allow-empty', '-m', message]);
    return run(['rev-parse', 'HEAD']);
  };
  const upstreamOld = commit('upstream v0', { 'a.txt': 'upstream\n' });
  run(['checkout', '-q', '-b', 'snotra']);
  const oldSnotra = commit('old fork patch\n\nSnotra-Feature: goal', {
    'UPSTREAM.md': '- Commit de base : `old`\n',
    'goal.txt': 'old\n',
  });
  run(['checkout', '-q', 'main']);
  const upstreamNew = commit('upstream v1', { 'b.txt': 'newer\n' });
  run(['update-ref', 'refs/remotes/upstream/main', upstreamNew]);
  run(['checkout', '-q', '-b', 'snotra-next']);
  const carnetText = carnet(
    [section('goal', [scenario('a', 'Test : [`tests/goal.test.mts`](tests/goal.test.mts)')])],
    [`- Commit de base : \`${upstreamNew}\``],
  );
  const rebuilt = commit('feat(snotra): goal\n\nSnotra-Feature: goal', {
    'UPSTREAM.md': carnetText,
    'goal.txt': 'new\n',
    'tests/goal.test.mts': 'ok\n',
  });
  return { root, git, run, commit, upstreamOld, upstreamNew, oldSnotra, rebuilt, carnetText };
}

test('real repository: a rebuilt branch joined to the old snotra by an ours merge passes and fast-forwards', () => {
  const { git, run, oldSnotra, rebuilt } = realRepository();
  run(['merge', '-q', '-s', 'ours', '--no-edit', 'snotra']);
  const merged = run(['rev-parse', 'HEAD']);
  assert.equal(run(['rev-parse', `${merged}^{tree}`]), run(['rev-parse', `${rebuilt}^{tree}`]));
  assert.deepEqual(commitFaults(merged, git), []);
  assert.deepEqual(pushedChecks(`HEAD ${merged} refs/heads/snotra ${oldSnotra}\n`, git), {
    commits: [merged],
    faults: [],
  });
});

test('real repository: a rebuilt branch pushed to snotra without the ours merge is refused', () => {
  const { git, oldSnotra, rebuilt } = realRepository();
  assert.deepEqual(pushedChecks(`HEAD ${rebuilt} refs/heads/snotra ${oldSnotra}\n`, git), {
    commits: [rebuilt],
    faults: [
      `le push vers snotra n’est pas une avance de ${oldSnotra.slice(0, 9)} : des commits déjà poussés seraient perdus. Une branche refaite rejoint snotra par git merge -s ours snotra, jamais par un rebase ni un push en force`,
    ],
  });
});

test('real repository: a snotra commit unknown here asks to fetch it before the push', () => {
  const { git, rebuilt } = realRepository();
  const unknown = '1234567890123456789012345678901234567890';
  assert.deepEqual(pushedChecks(`HEAD ${rebuilt} refs/heads/snotra ${unknown}\n`, git).faults, [
    `le commit ${unknown.slice(0, 9)} de snotra sur le fork est absent ici : git fetch origin snotra, puis relancer le push`,
  ]);
});

test('real repository: a fork commit pushed to main is refused', () => {
  const { git, rebuilt } = realRepository();
  assert.deepEqual(pushedChecks(`${rebuilt} ${rebuilt} refs/heads/main ${ZERO}\n`, git), {
    commits: [],
    faults: [
      `le commit ${rebuilt.slice(0, 9)} du fork est poussé vers main : main reste la copie de l’origine`,
    ],
  });
});

test('real repository: an upstream merge that moves the base adds no commit to name', () => {
  const { root, git, run, commit, carnetText, upstreamNew } = realRepository();
  run(['checkout', '-q', 'main']);
  const upstreamNext = commit('upstream v2', { 'c.txt': 'next\n' });
  run(['update-ref', 'refs/remotes/upstream/main', upstreamNext]);
  run(['checkout', '-q', 'snotra-next']);
  run(['merge', '-q', '--no-commit', 'main']);
  writeFileSync(join(root, 'UPSTREAM.md'), carnetText.replace(upstreamNew, upstreamNext));
  run(['add', 'UPSTREAM.md']);
  run(['commit', '-q', '--no-edit']);
  assert.deepEqual(commitFaults(run(['rev-parse', 'HEAD']), git), []);
});

test('real repository: an upstream merge that leaves the base behind is refused', () => {
  const { git, run, commit, upstreamNew } = realRepository();
  run(['checkout', '-q', 'main']);
  const upstreamNext = commit('upstream v2', { 'c.txt': 'next\n' });
  run(['update-ref', 'refs/remotes/upstream/main', upstreamNext]);
  run(['checkout', '-q', 'snotra-next']);
  run(['merge', '-q', '--no-edit', 'main']);
  assert.deepEqual(commitFaults(run(['rev-parse', 'HEAD']), git), [
    `la branche contient ${upstreamNext.slice(0, 9)} de refs/remotes/upstream/main, plus récent que la base ${upstreamNew.slice(0, 9)} : la base est le dernier commit de main de l’amont fusionné`,
  ]);
});

test('real repository: a commit without its feature line, or citing a missing test, is refused', () => {
  const { git, carnetText, commit } = realRepository();
  const bare = commit('fix(snotra): no feature', { 'goal.txt': 'fixed\n' });
  assert.deepEqual(commitFaults(bare, git), [
    `commit ajouté ${bare.slice(0, 9)} sans ligne « Snotra-Feature: <slug> »`,
  ]);
  const missing = commit('docs(snotra): cite a test\n\nSnotra-Feature: goal', {
    'UPSTREAM.md': carnetText.replace(
      'tests/goal.test.mts)',
      'tests/goal.test.mts) ; `tests/none.test.mts`',
    ),
    'goal.txt': 'fixed again\n',
  });
  assert.deepEqual(commitFaults(missing, git), [
    `commit ajouté ${bare.slice(0, 9)} sans ligne « Snotra-Feature: <slug> »`,
    'le scénario « a » de goal cite tests/none.test.mts, absent du commit',
  ]);
});

test('real repository: a base that is no upstream main commit, or not an ancestor, is refused', () => {
  const { git, run, commit, carnetText, upstreamNew, oldSnotra, rebuilt } = realRepository();
  const stray = commit('wrong base\n\nSnotra-Feature: goal', {
    'UPSTREAM.md': carnetText.replace(upstreamNew, rebuilt),
  });
  assert.deepEqual(commitFaults(stray, git), [
    `la base ${rebuilt.slice(0, 9)} n’est sur aucune branche main d’un dépôt distant : git fetch https://github.com/danny-avila/LibreChat.git main:refs/remotes/upstream/main`,
  ]);
  run(['checkout', '-q', 'main']);
  const upstreamNext = commit('upstream v2', { 'c.txt': 'next\n' });
  run(['update-ref', 'refs/remotes/upstream/main', upstreamNext]);
  run(['checkout', '-q', 'snotra-next']);
  const ahead = commit('base ahead\n\nSnotra-Feature: goal', {
    'UPSTREAM.md': carnetText.replace(upstreamNew, upstreamNext),
  });
  assert.deepEqual(commitFaults(ahead, git), [
    `la base ${upstreamNext.slice(0, 9)} n’est pas un ancêtre du commit ${ahead.slice(0, 9)}`,
  ]);
  assert.ok(oldSnotra);
});

test('reads the base line with the separators the image workflow reads, and no other', () => {
  for (const space of [' ', '\t', '\u00a0', '\u202f', '']) {
    assert.equal(
      readCarnet(carnet([], [`- Commit de base${space}:${space}\`${BASE}\``])).base,
      BASE,
    );
  }
  assert.throws(
    () => readCarnet(carnet([], [`- Commit de base\u2003: \`${BASE}\``])),
    /introuvable/,
  );
  assert.throws(() => readCarnet(carnet([], [`  Commit de base : \`${BASE}\``])), /introuvable/);
});

test('real repository: deleting snotra, then pushing it anew, is refused at both steps', () => {
  const { git, oldSnotra, rebuilt } = realRepository();
  assert.deepEqual(pushedChecks(`(delete) ${ZERO} refs/heads/snotra ${oldSnotra}\n`, git), {
    commits: [],
    faults: ['la suppression de snotra est refusée : des commits déjà poussés seraient perdus'],
  });
  assert.deepEqual(pushedChecks(`HEAD ${rebuilt} refs/heads/snotra ${ZERO}\n`, git), {
    commits: [rebuilt],
    faults: [
      'le push crée snotra sur le fork : snotra y existe déjà, une création cache une suppression. git fetch origin snotra, puis pousser une avance',
    ],
  });
});
