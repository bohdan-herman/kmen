#!/usr/bin/env node
/**
 * Worker bundle budget (architecture §11.1, Workers limits). Reads the output
 * of `wrangler deploy --dry-run --outdir <dir>` and fails when the bundle
 * grows past the budget — for example when a dev tool's wasm slips into the
 * trace (see `outputFileTracingExcludes` in next.config.ts).
 *
 * Usage: node scripts/check-worker-size.mjs <outdir>
 */
import { closeSync, fstatSync, openSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";

// 7 MiB gzip (ADR 0020): the measured 6,602 KiB plus headroom, under the
// Workers Paid 10 MiB compressed limit. Guards against regressions.
const BUDGET_GZIP_BYTES = 7 * 1024 * 1024;

const outdir = process.argv[2];
if (outdir === undefined) {
  console.error("Usage: node scripts/check-worker-size.mjs <wrangler --outdir>");
  process.exit(1);
}

/** Reads a regular file through one descriptor, so the check and the read see the same file. */
function readRegularFile(file) {
  const fd = openSync(file, "r");
  try {
    return fstatSync(fd).isFile() ? readFileSync(fd) : null;
  } finally {
    closeSync(fd);
  }
}

let raw = 0;
let gzip = 0;
const modules = [];
for (const name of readdirSync(outdir)) {
  if (name.endsWith(".map") || name === "README.md") {
    continue;
  }
  const bytes = readRegularFile(path.join(outdir, name));
  if (bytes === null) {
    continue;
  }
  const compressed = gzipSync(bytes, { level: 9 }).length;
  raw += bytes.length;
  gzip += compressed;
  modules.push({ name: name.replace(/^[0-9a-f]{40}-/, ""), raw: bytes.length, gzip: compressed });
}

const kib = (bytes) => `${(bytes / 1024).toFixed(0)} KiB`;
for (const entry of modules.toSorted((a, b) => b.gzip - a.gzip)) {
  console.log(`${kib(entry.gzip).padStart(10)} gzip  ${kib(entry.raw).padStart(10)} raw  ${entry.name}`);
}
console.log(`Worker bundle: ${kib(gzip)} gzip (budget ${kib(BUDGET_GZIP_BYTES)}), ${kib(raw)} raw.`);

if (gzip > BUDGET_GZIP_BYTES) {
  console.error("Worker bundle over budget.");
  process.exit(1);
}
