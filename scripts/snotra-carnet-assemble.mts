#!/usr/bin/env node
/**
 * Fork snotra: builds UPSTREAM.md from its header (sections 1 and 2) and one
 * file per feature, as written when the fork is rebuilt on a new base: each
 * agent writes the section of its feature in its own file, and this script
 * puts them together.
 *
 * Each file holds one feature: a title "Fonctionnalité : …" at any heading
 * level, a line "Slug : <slug>", its scenarios ("Scénario : …"). Headings are
 * set to the carnet's levels (feature ###, scenario ####, anything else #####),
 * and the sections follow in slug order, which needs no list to keep. A file
 * without slug or title, or a slug given twice, is refused and nothing is
 * written. What the push check (snotra-upstream.mts) would refuse on its own
 * (a scenario without test, a hash) is printed as a warning.
 *
 *   node scripts/snotra-carnet-assemble.mts <header.md> <directory> [--out <file>]
 *
 * Without --out the carnet goes to stdout.
 */

import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { carnetFaults, readCarnet } from './snotra-upstream.mts';

export interface Fragment {
  name: string;
  text: string;
}

export interface Assembly {
  text: string;
  /** Refusals: nothing may be written. */
  faults: string[];
  /** What the push check would refuse in the assembled carnet. */
  warnings: string[];
}

const HEADING = /^#{1,6}\s+(.*)$/;
const PLACEHOLDER_BASE = `- Commit de base : \`${'0'.repeat(40)}\`\n`;

function normalizeHeadings(text: string): string {
  return text
    .split(/\r?\n/)
    .map((line) => {
      const heading = HEADING.exec(line);
      if (!heading) {
        return line;
      }
      const title = heading[1];
      if (/^Fonctionnalité\s*:/.test(title)) {
        return `### ${title}`;
      }
      if (/^Scénario\s*:/.test(title)) {
        return `#### ${title}`;
      }
      return `##### ${title}`;
    })
    .join('\n')
    .trim();
}

export function assembleCarnet(header: string, fragments: Fragment[]): Assembly {
  const faults: string[] = [];
  const sections: { slug: string; text: string }[] = [];
  const owners = new Map<string, string>();
  for (const fragment of [...fragments].sort((a, b) => a.name.localeCompare(b.name))) {
    const text = normalizeHeadings(fragment.text);
    const features = readCarnet(PLACEHOLDER_BASE + text).features;
    if (features.length === 0) {
      faults.push(`${fragment.name} : pas de titre « Fonctionnalité : … »`);
      continue;
    }
    if (features.length > 1) {
      faults.push(`${fragment.name} : plusieurs fonctionnalités, une seule par fichier`);
      continue;
    }
    const slug = features[0].slug;
    if (!slug) {
      faults.push(`${fragment.name} : pas de ligne « Slug : <slug> »`);
      continue;
    }
    const owner = owners.get(slug);
    if (owner) {
      faults.push(`${fragment.name} : le slug ${slug} est déjà celui de ${owner}`);
      continue;
    }
    owners.set(slug, fragment.name);
    sections.push({ slug, text });
  }
  sections.sort((a, b) => a.slug.localeCompare(b.slug));
  const text = [header.trimEnd(), ...sections.map((section) => section.text)].join('\n\n') + '\n';
  if (faults.length > 0) {
    return { text, faults, warnings: [] };
  }
  try {
    return { text, faults, warnings: carnetFaults(readCarnet(text)) };
  } catch (error) {
    return { text, faults: [error instanceof Error ? error.message : String(error)], warnings: [] };
  }
}

function main(): number {
  const args = process.argv.slice(2);
  const outIndex = args.indexOf('--out');
  const out = outIndex >= 0 ? args[outIndex + 1] : undefined;
  const [headerPath, directory] = args.filter(
    (_, index) => outIndex < 0 || (index !== outIndex && index !== outIndex + 1),
  );
  if (!headerPath || !directory || (outIndex >= 0 && !out)) {
    console.error(
      'usage : node scripts/snotra-carnet-assemble.mts <header.md> <directory> [--out <file>]',
    );
    return 1;
  }
  const fragments = readdirSync(directory)
    .filter((name) => name.endsWith('.md'))
    .map((name) => ({ name, text: readFileSync(join(directory, name), 'utf8') }));
  const assembly = assembleCarnet(readFileSync(headerPath, 'utf8'), fragments);
  for (const fault of assembly.faults) {
    console.error(`refusé : ${fault}`);
  }
  if (assembly.faults.length > 0) {
    return 1;
  }
  for (const warning of assembly.warnings) {
    console.error(`à reprendre : ${warning}`);
  }
  if (out) {
    writeFileSync(out, assembly.text);
    console.error(`${out} : ${fragments.length} fonctionnalités assemblées.`);
  } else {
    process.stdout.write(assembly.text);
  }
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = main();
  } catch (error) {
    console.error(
      `snotra-carnet-assemble : ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exitCode = 1;
  }
}
