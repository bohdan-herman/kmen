#!/usr/bin/env node
/**
 * ADR 0008 budget: the parser worker (SheetJS + Papa Parse + the parser)
 * stays ≤ 300 KB gzip. The chunks are found by string literals SheetJS and
 * Papa Parse keep through minification. Run after `next build`.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";

const CLIENT_DIR = path.resolve(".next/static");
const BUDGET_BYTES = 300 * 1024;
/** A string literal SheetJS keeps through minification (its SYLK writer). */
const SHEETJS_SIGNATURE = "ID;PSheetJS;N;E";
/** Papa Parse's own error text. */
const PAPA_SIGNATURE = "UndetectableDelimiter";

function* walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      yield* walk(full);
    } else if (entry.name.endsWith(".js")) {
      yield full;
    }
  }
}

const chunks = [...walk(CLIENT_DIR)]
  .map((file) => ({ file: path.relative(process.cwd(), file), source: readFileSync(file) }))
  .filter(({ source }) => source.includes(SHEETJS_SIGNATURE) || source.includes(PAPA_SIGNATURE));

if (chunks.length === 0) {
  console.error("No chunk contains SheetJS or Papa Parse: is the parser worker still built?");
  process.exit(1);
}
const gzip = chunks.reduce((total, { source }) => total + gzipSync(source).byteLength, 0);
for (const { file, source } of chunks) {
  console.log(`  ${file}: ${(gzipSync(source).byteLength / 1024).toFixed(1)} KB gzip`);
}
const report = `parser worker: ${(gzip / 1024).toFixed(1)} KB gzip in ${chunks.length} chunk(s) (budget ${BUDGET_BYTES / 1024} KB)`;
if (gzip > BUDGET_BYTES) {
  console.error(`Over budget — ${report}`);
  process.exit(1);
}
console.log(report);
