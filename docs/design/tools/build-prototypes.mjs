#!/usr/bin/env node
// Compiles the prototype stylesheet with the real Tailwind CSS 4 compiler and
// the real src/styles/tokens.css, so prototypes use exactly the utilities the
// app will use. Prototypes only — the app gets its CSS from Next.js.
//
//   node docs/design/tools/build-prototypes.mjs
//
// Works without a package.json in the repo: Tailwind is installed once into a
// cache folder outside the repository (os.tmpdir()/kmen-prototype-build).

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const TAILWIND = '4.3.5';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const protoDir = join(root, 'docs/design/prototypes');
const work = join(tmpdir(), 'kmen-prototype-build');
mkdirSync(work, { recursive: true });

if (!existsSync(join(work, 'node_modules/@tailwindcss/cli'))) {
  writeFileSync(join(work, 'package.json'), '{"private":true}');
  execFileSync('npm', ['install', '--silent', `tailwindcss@${TAILWIND}`, `@tailwindcss/cli@${TAILWIND}`], {
    cwd: work,
    stdio: 'inherit',
  });
}

const input = join(work, 'input.css');
writeFileSync(
  input,
  [
    '@import "tailwindcss" source(none);',
    `@import "${join(root, 'src/styles/tokens.css')}";`,
    `@source "${protoDir}";`,
    // next/font exposes these variables on <html> in the app; prototypes load
    // the same families from Google Fonts.
    ':root { --font-plex-sans: "IBM Plex Sans"; --font-plex-mono: "IBM Plex Mono"; }',
    'html { font-family: var(--font-sans); -webkit-font-smoothing: antialiased; }',
    '.tabular { font-variant-numeric: tabular-nums; }',
    '',
  ].join('\n'),
);

execFileSync(
  join(work, 'node_modules/.bin/tailwindcss'),
  ['-i', input, '-o', join(protoDir, 'prototypes.css'), '--minify'],
  { cwd: work, stdio: 'inherit' },
);
console.log('wrote docs/design/prototypes/prototypes.css');
