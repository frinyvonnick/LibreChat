import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { assembleCarnet } from './snotra-carnet-assemble.mts';

const HEADER =
  '# UPSTREAM\n\n- Commit de base : `f445c04b73675af84b80c66b4fa9c62a919620a8`\n\n## 3. Les fonctionnalités\n';

const fragment = (title: string, slug: string | null, extra = ''): string =>
  [
    `# Fonctionnalité : ${title}`,
    '',
    ...(slug === null ? [] : [`Slug : ${slug}`, '']),
    '## Scénario : a',
    '',
    '- Étant donné x',
    '',
    'Test : `api/a.spec.ts`',
    extra,
  ].join('\n');

test('puts the header first, then one section per file in slug order, headings at their level', () => {
  const { text, faults, warnings } = assembleCarnet(HEADER, [
    { name: 'zeta.md', text: fragment('Z', 'goal') },
    { name: 'alpha.md', text: fragment('A', 'image', '\n### Note\n\nretirée\n') },
  ]);
  assert.deepEqual(faults, []);
  assert.deepEqual(warnings, []);
  assert.equal(
    text,
    [
      HEADER.trimEnd(),
      '',
      '### Fonctionnalité : Z',
      '',
      'Slug : goal',
      '',
      '#### Scénario : a',
      '',
      '- Étant donné x',
      '',
      'Test : `api/a.spec.ts`',
      '',
      '### Fonctionnalité : A',
      '',
      'Slug : image',
      '',
      '#### Scénario : a',
      '',
      '- Étant donné x',
      '',
      'Test : `api/a.spec.ts`',
      '',
      '##### Note',
      '',
      'retirée',
      '',
    ].join('\n'),
  );
});

test('refuses a file without slug, a file without feature title, and a slug given twice', () => {
  const { faults } = assembleCarnet(HEADER, [
    { name: 'a.md', text: fragment('A', null) },
    { name: 'b.md', text: 'Slug : b\n\nnothing\n' },
    { name: 'c.md', text: fragment('C', 'goal') },
    { name: 'd.md', text: fragment('D', 'goal') },
  ]);
  assert.deepEqual(faults, [
    'a.md : pas de ligne « Slug : <slug> »',
    'b.md : pas de titre « Fonctionnalité : … »',
    'd.md : le slug goal est déjà celui de c.md',
  ]);
});

test('warns about what the push check would refuse in the assembled carnet', () => {
  const { faults, warnings } = assembleCarnet(HEADER, [
    { name: 'a.md', text: fragment('A', 'goal').replace('Test : `api/a.spec.ts`', 'Test : aucun') },
  ]);
  assert.deepEqual(faults, []);
  assert.deepEqual(warnings, [
    'le scénario « a » de goal ne cite aucun fichier de test (ligne « Test : »)',
  ]);
});
