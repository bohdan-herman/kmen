import { CHUNK_SIZE, MAX_CHUNK_BODY_BYTES, type NormalisedRow } from "@/features/imports/schemas";

const encoder = new TextEncoder();

function byteLength(text: string): number {
  return encoder.encode(text).byteLength;
}

/** A row's share of the 1 MiB body when a chunk is full (≈ 520 bytes). */
const ROW_BUDGET = Math.floor(MAX_CHUNK_BODY_BYTES / CHUNK_SIZE) - 8;

/** Drops raw cells from the end until the row fits its share; the mapped fields are never touched. */
function fitRow(row: NormalisedRow): NormalisedRow {
  const entries = Object.entries(row.raw);
  let fitted = row;
  while (entries.length > 0 && byteLength(JSON.stringify(fitted)) > ROW_BUDGET) {
    entries.pop();
    fitted = { ...row, raw: Object.fromEntries(entries) };
  }
  return fitted;
}

/**
 * The JSON body of chunk `index` (lines `index·2000 + 1 …`), at most 1 MiB
 * (ADR 0008). Rows with wide raw snapshots are trimmed only when the whole
 * body would not fit; the server rejects anything larger.
 */
export function chunkBody(rows: readonly NormalisedRow[], index: number): string {
  const slice = rows.slice(index * CHUNK_SIZE, (index + 1) * CHUNK_SIZE);
  const body = JSON.stringify({ rows: slice });
  if (byteLength(body) <= MAX_CHUNK_BODY_BYTES) {
    return body;
  }
  return JSON.stringify({ rows: slice.map(fitRow) });
}
