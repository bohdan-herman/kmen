#!/usr/bin/env node
// Copies the screenshots a review cites into docs/design/reviews/<name>/ as
// palette PNGs (sharp, ~70 % smaller). Only files linked from the review
// markdown are copied:  node publish.mjs <review.md> <srcDir>
import { readFileSync, mkdirSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import sharp from 'sharp';

const [md, src] = process.argv.slice(2);
const dir = join(dirname(resolve(md)), basename(md, '.md'));
mkdirSync(dir, { recursive: true });
const names = [...new Set([...readFileSync(md, 'utf8').matchAll(/\]\(M9\/([^)]+\.png)\)/g)].map((m) => m[1]))];
let total = 0;
for (const n of names) {
  const out = join(dir, n);
  await sharp(join(src, n)).png({ palette: true, quality: 85, compressionLevel: 9, effort: 8 }).toFile(out);
  total += statSync(out).size;
}
console.log(`${names.length} screenshots, ${(total / 1024 / 1024).toFixed(1)} MB → ${dir}`);
