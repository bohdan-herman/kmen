#!/usr/bin/env node
// Copies the screenshots the re-check cites (links to M9/recheck/…) into
// docs/design/reviews/M9/recheck/ as palette PNGs:  node recheck-publish.mjs <review.md> <srcDir>
import { readFileSync, mkdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import sharp from 'sharp';

const [md, src] = process.argv.slice(2);
const dir = join(dirname(resolve(md)), 'M9', 'recheck');
mkdirSync(dir, { recursive: true });
const names = [...new Set([...readFileSync(md, 'utf8').matchAll(/\]\(M9\/recheck\/([^)]+\.png)\)/g)].map((m) => m[1]))];
let total = 0;
for (const n of names) {
  const out = join(dir, n);
  await sharp(join(src, n)).png({ palette: true, quality: 85, compressionLevel: 9, effort: 8 }).toFile(out);
  total += statSync(out).size;
}
console.log(`${names.length} screenshots, ${(total / 1024 / 1024).toFixed(1)} MB → ${dir}`);
