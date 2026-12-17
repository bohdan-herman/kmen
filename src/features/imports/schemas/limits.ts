/**
 * Limits of the import pipeline (ADR 0007, ADR 0008), shared by the parser
 * worker, the UI and the server — the server enforces every one of them again.
 */

/** Largest statement file accepted (15 MiB; the database checks it too). */
export const MAX_FILE_BYTES = 15 * 1024 * 1024;

/** XLSX zip guard: total uncompressed size and sheet count from the central directory (T-IN-10). */
export const MAX_UNCOMPRESSED_BYTES = 150 * 1024 * 1024;
export const MAX_SHEETS = 50;

/** Data rows per file. */
export const MAX_ROWS = 200_000;

/** Rows per ingest chunk, and the most chunks one import may have (200,000 / 2,000). */
export const CHUNK_SIZE = 2_000;
export const MAX_CHUNKS = MAX_ROWS / CHUNK_SIZE;

/** Hard cap of one chunk request body (≈ 600 KB expected). */
export const MAX_CHUNK_BODY_BYTES = 1024 * 1024;

/** Cell text is cut here before anything else looks at it. */
export const MAX_CELL_CHARS = 1_000;

/** The raw-cells snapshot kept per line for the "source row" panel. */
export const MAX_RAW_CHARS = 2_048;

/** Field lengths of a statement line (architecture §9.1). */
export const MAX_POLICY_NUMBER = 60;
export const MAX_CLIENT_NAME = 200;
export const MAX_PRODUCT = 100;
export const MAX_VEHICLE_REF = 40;

/** |amount| must stay below this many haléře (database check `statement_lines_amount_chk`). */
export const AMOUNT_LIMIT_MINOR = 10_000_000_000;

/** A parse that has not answered after this long is killed (T-IN-10). */
export const PARSE_TIMEOUT_MS = 30_000;

/** Rows shown in the preview, and the most row errors kept for display. */
export const PREVIEW_ROWS = 50;
export const MAX_REPORTED_ERRORS = 200;

export function chunkCountFor(rowCount: number): number {
  return Math.ceil(rowCount / CHUNK_SIZE);
}
