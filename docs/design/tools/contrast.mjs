#!/usr/bin/env node
// WCAG 2.2 contrast check for the Kmen tokens — no dependencies.
//
//   node docs/design/tools/contrast.mjs            # table to stdout, exit 1 on failure
//   node docs/design/tools/contrast.mjs --md       # Markdown table for 02-design-system.md
//
// Reads every `--k-*: light-dark(<light>, <dark>)` from src/styles/tokens.css,
// converts OKLCH → sRGB (reports values outside the sRGB gamut), composites
// translucent colours over the surface they sit on, and checks each pair
// below against its WCAG 2.2 threshold:
//   4.5 — text (1.4.3) · 3 — UI boundaries, focus, graphics (1.4.11).
// Pairs marked `info` are reported, never failed (e.g. disabled text, which
// WCAG exempts).

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const css = readFileSync(resolve(root, 'src/styles/tokens.css'), 'utf8');
const md = process.argv.includes('--md');

// ---- parse -------------------------------------------------------------
const tokens = {};
for (const m of css.matchAll(/--(k-[a-z0-9-]+):\s*light-dark\(\s*(oklch\([^)]*\))\s*,\s*(oklch\([^)]*\))\s*\)/g)) {
  tokens[m[1]] = { light: parseOklch(m[2]), dark: parseOklch(m[3]) };
}

function parseOklch(s) {
  const m = s.match(/oklch\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*(?:\/\s*([\d.]+))?\s*\)/);
  if (!m) throw new Error(`Cannot parse ${s}`);
  return { l: +m[1], c: +m[2], h: +m[3], a: m[4] === undefined ? 1 : +m[4] };
}

// ---- colour maths (Björn Ottosson's OKLab, sRGB transfer per IEC 61966-2-1) --
function oklchToLinearSrgb({ l, c, h }) {
  const hr = (h * Math.PI) / 180;
  const a = c * Math.cos(hr);
  const b = c * Math.sin(hr);
  const l_ = l + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = l - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = l - 0.0894841775 * a - 1.291485548 * b;
  const L = l_ ** 3;
  const M = m_ ** 3;
  const S = s_ ** 3;
  return [
    4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S,
    -1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S,
    -0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S,
  ];
}
const encode = (x) => (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055);
const decode = (x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
const clamp = (x) => Math.min(1, Math.max(0, x));

function toSrgb(col) {
  const lin = oklchToLinearSrgb(col);
  const outOfGamut = lin.some((v) => v < -0.0005 || v > 1.0005);
  return { rgb: lin.map((v) => encode(clamp(v))), a: col.a, outOfGamut };
}
function over(fg, bg) {
  // Composite in gamma-encoded sRGB, as browsers do.
  return { rgb: fg.rgb.map((v, i) => v * fg.a + bg.rgb[i] * (1 - fg.a)), a: 1, outOfGamut: false };
}
const luminance = ({ rgb }) => 0.2126 * decode(rgb[0]) + 0.7152 * decode(rgb[1]) + 0.0722 * decode(rgb[2]);
const ratio = (a, b) => {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};
const hex = ({ rgb }) => '#' + rgb.map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('');

// ---- what must pass ----------------------------------------------------
// [label, foreground token, background token(s), threshold, kind]
// A background written "a>b" means token a composited over token b.
const SURFACES = ['k-gray-1', 'k-gray-2', 'k-gray-3', 'k-hover>k-gray-1', 'k-accent-subtle'];
const PAIRS = [
  ['Text', 'k-gray-11', SURFACES, 4.5],
  ['Text muted', 'k-gray-10', SURFACES, 4.5],
  ['Text subtle', 'k-gray-9', SURFACES, 4.5],
  ['Text subtle on pressed row', 'k-gray-9', ['k-pressed>k-gray-1', 'k-accent-subtle-hover'], 4.5],
  ['Text muted on status tints (banners)', 'k-gray-10', ['k-info-subtle', 'k-warning-subtle', 'k-danger-subtle', 'k-success-subtle'], 4.5],
  ['Disabled text (exempt)', 'k-gray-7', ['k-gray-1', 'k-gray-3'], 0, 'info'],
  ['Accent text / link', 'k-accent-text', ['k-gray-1', 'k-gray-2', 'k-gray-3', 'k-accent-subtle'], 4.5],
  ['On accent (primary button)', 'k-on-accent', ['k-accent', 'k-accent-hover'], 4.5],
  ['Primary button edge', 'k-accent', ['k-gray-1', 'k-gray-3'], 3],
  ['Control boundary', 'k-gray-8', ['k-gray-1', 'k-gray-2', 'k-gray-3'], 3],
  ['Focus ring', 'k-focus', ['k-gray-1', 'k-gray-2', 'k-gray-3', 'k-accent-subtle'], 3],
  ['Checked checkbox / switch on', 'k-accent', ['k-gray-1', 'k-gray-3', 'k-accent-subtle'], 3],
  ['Selected row edge (accent bar)', 'k-accent', ['k-accent-subtle'], 3],
  ['Success text', 'k-success-text', ['k-gray-1', 'k-gray-3', 'k-success-subtle'], 4.5],
  ['Warning text', 'k-warning-text', ['k-gray-1', 'k-gray-3', 'k-warning-subtle'], 4.5],
  ['Danger text', 'k-danger-text', ['k-gray-1', 'k-gray-3', 'k-danger-subtle', 'k-accent-subtle'], 4.5],
  ['Info text', 'k-info-text', ['k-gray-1', 'k-gray-3', 'k-info-subtle'], 4.5],
  ['On success solid', 'k-success-on-solid', ['k-success-solid'], 4.5],
  ['On warning solid', 'k-warning-on-solid', ['k-warning-solid'], 4.5],
  ['On danger solid', 'k-danger-on-solid', ['k-danger-solid'], 4.5],
  ['On info solid', 'k-info-on-solid', ['k-info-solid'], 4.5],
  ['Progress fill vs track', 'k-success-solid', ['k-gray-4'], 3],
  ['Progress fill (accent) vs track', 'k-accent', ['k-gray-4'], 3],
  ['Danger solid edge', 'k-danger-solid', ['k-gray-1', 'k-gray-3'], 3],
];

function resolveBg(spec, mode) {
  const parts = spec.split('>');
  let col = toSrgb(tokens[parts.at(-1)][mode]);
  for (let i = parts.length - 2; i >= 0; i--) col = over(toSrgb(tokens[parts[i]][mode]), col);
  return col;
}

let failures = 0;
const rows = [];
const gamutWarnings = new Set();
for (const [name, tok] of Object.entries(tokens))
  for (const mode of ['light', 'dark']) if (toSrgb(tok[mode]).outOfGamut) gamutWarnings.add(`${name} (${mode})`);

for (const [label, fgTok, bgs, min, kind] of PAIRS) {
  for (const bgSpec of bgs) {
    const r = {};
    for (const mode of ['light', 'dark']) {
      const bg = resolveBg(bgSpec, mode);
      let fg = toSrgb(tokens[fgTok][mode]);
      if (fg.a < 1) fg = over(fg, bg);
      const value = ratio(fg, bg);
      const pass = kind === 'info' || value >= min;
      if (!pass) failures++;
      r[mode] = { value, pass, fg: hex(fg), bg: hex(bg) };
    }
    rows.push({ label, fgTok, bgSpec, min, kind, ...r });
  }
}

const fmt = (x) => `${x.value.toFixed(2)}${x.pass ? '' : ' FAIL'}`;
if (md) {
  console.log('| Pair | Foreground | Background | Min | Light | Dark |');
  console.log('|---|---|---|---|---|---|');
  for (const r of rows)
    console.log(
      `| ${r.label} | \`${r.fgTok}\` | \`${r.bgSpec}\` | ${r.kind === 'info' ? 'info' : r.min + ':1'} | ${fmt(r.light)} | ${fmt(r.dark)} |`,
    );
} else {
  for (const r of rows)
    console.log(
      `${r.label.padEnd(34)} ${r.fgTok.padEnd(20)} on ${r.bgSpec.padEnd(26)} min ${String(r.min).padEnd(4)} light ${fmt(r.light).padEnd(11)} dark ${fmt(r.dark)}`,
    );
}
console.log(md ? '' : '');
console.log(`${rows.length * 2} checks, ${failures} failures.`);
if (gamutWarnings.size) console.log(`Outside sRGB (clipped for the check): ${[...gamutWarnings].join(', ')}`);
process.exit(failures ? 1 : 0);
