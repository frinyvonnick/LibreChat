import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { addedCommits, readUpstream, upstreamFaults } from './snotra-upstream.mts';

const ADDED = [
  '81cded98e0000000000000000000000000000000',
  '6f73421bb0000000000000000000000000000000',
];

const upstream = (
  qaLines: string[],
  listLines: string[] = ['- `81cded98e` a', '- `6f73421bb` b'],
): string =>
  [
    '# UPSTREAM',
    '',
    '- Commit de base : `d4e85d2205c78413ee27d631d7e3b7313556f21d`',
    '',
    '## Les commits ajoutés',
    '',
    ...listLines,
    '',
    'Fusions, hors liste : `f4ec028d5`.',
    '',
    '## QA',
    '',
    ...qaLines,
  ].join('\n');

test('reads the base, the listed commits and the commits each scenario names', () => {
  const read = readUpstream(
    upstream([
      'Commit : `81cded98e` — Test : `a.spec.ts`',
      'Commit : `81cded98e`, `6f73421bb` — Test : aucun',
    ]),
  );
  assert.equal(read.base, 'd4e85d2205c78413ee27d631d7e3b7313556f21d');
  assert.deepEqual(read.listed, ['81cded98e', '6f73421bb']);
  assert.deepEqual(read.scenarioCommits, ['81cded98e', '81cded98e', '6f73421bb']);
});

test('finds nothing wrong when every added commit is listed and answers a scenario', () => {
  const read = readUpstream(
    upstream(['Commit : `81cded98e` — Test : x', 'Commit : `6f73421bb` — Test : aucun']),
  );
  assert.deepEqual(upstreamFaults(read, ADDED), []);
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
  const read = readUpstream(
    upstream(
      ['Commit : `81cded98e` — Test : x', 'Commit : `6f73421bb` — Test : x'],
      ['- `81cded98e` a', '- `0123456789` c'],
    ),
  );
  assert.deepEqual(upstreamFaults(read, ADDED), [
    'commit ajouté 6f73421bb absent de la liste des commits ajoutés',
    'la liste des commits ajoutés cite 0123456789, qui n’est pas un commit ajouté (fusion, commit amont ou hash faux)',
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

test('refuses a file without a base commit', () => {
  assert.throws(() => readUpstream('# UPSTREAM\n'), /Commit de base/);
});
