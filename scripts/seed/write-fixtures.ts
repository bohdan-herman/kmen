/**
 * Writes the statement fixtures (roadmap M2.1) — generated, never committed:
 *
 *   node scripts/seed/write-fixtures.ts [outDir]     (npm run seed:fixtures)
 *
 * - statements/: the demo month's 11 files, one per fictional insurer
 * - bench/:      the same layouts scaled to ≈ 50,000 rows (parse benchmark)
 * - edge/:       empty, BOM-less 1250, zip bomb, formulas, too many rows, …
 * - manifest.json: rows, amount totals and expectations per file
 *
 * Deterministic: the fixed seed and month give identical bytes on every run.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import { edgeFixtures } from "./edge-cases.ts";
import { INSURER_CODES } from "../../src/features/demo/seed/insurers.ts";
import { statementFor } from "../../src/features/demo/seed/statements.ts";

export const FIXTURE_SEED = 20_261_101;
export const FIXTURE_MONTH = "2026-11";
/** ≈ 50,000 rows across the 11 layouts (architecture §11.1 parse budget). */
export const BENCH_SCALE = 8.76;

const outDir = path.resolve(process.argv[2] ?? "tests/fixtures/generated");

function write(dir: string, fileName: string, bytes: Uint8Array): string {
  mkdirSync(path.join(outDir, dir), { recursive: true });
  writeFileSync(path.join(outDir, dir, fileName), bytes);
  return `${dir}/${fileName}`;
}

const manifest = {
  seed: FIXTURE_SEED,
  month: FIXTURE_MONTH,
  statements: INSURER_CODES.map((code) => {
    const statement = statementFor(code, { seed: FIXTURE_SEED, month: FIXTURE_MONTH });
    return { code, path: write("statements", statement.fileName, statement.bytes), rowCount: statement.rowCount, amountTotalMinor: statement.amountTotalMinor };
  }),
  bench: INSURER_CODES.map((code) => {
    const statement = statementFor(code, { seed: FIXTURE_SEED, month: FIXTURE_MONTH, scale: BENCH_SCALE });
    return { code, path: write("bench", statement.fileName, statement.bytes), rowCount: statement.rowCount, amountTotalMinor: statement.amountTotalMinor };
  }),
  edge: edgeFixtures(FIXTURE_SEED, FIXTURE_MONTH).map((fixture) => ({ path: write("edge", fixture.fileName, fixture.bytes), expect: fixture.expect })),
};

writeFileSync(path.join(outDir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
const rows = (list: { rowCount: number }[]) => list.reduce((total, item) => total + item.rowCount, 0);
console.log(`Fixtures in ${outDir}: ${rows(manifest.statements)} demo rows, ${rows(manifest.bench)} benchmark rows, ${manifest.edge.length} edge cases.`);
