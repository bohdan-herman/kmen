import { describe, expect, it } from "vitest";

import { chunkBody } from "@/features/imports/parser/chunks";
import { CHUNK_SIZE, chunkBodySchema, MAX_CHUNK_BODY_BYTES, type NormalisedRow } from "@/features/imports/schemas";

/** Chunk bodies: exact line ranges and the 1 MiB cap (ADR 0008). */

function row(lineNo: number, rawWidth = 1): NormalisedRow {
  const raw = Object.fromEntries(Array.from({ length: rawWidth }, (_, column) => [`Sloupec ${column + 1}`, "x".repeat(60)]));
  return { lineNo, kind: "renewal", policyNumberRaw: `P-${lineNo}`, amountMinor: 100, raw };
}

const bytes = (text: string) => new TextEncoder().encode(text).byteLength;

describe("chunkBody", () => {
  it("holds lines index·2000 + 1 … of the statement, unchanged when it fits", () => {
    const rows = Array.from({ length: 4_500 }, (_, index) => row(index + 1));
    const second = chunkBodySchema.parse(JSON.parse(chunkBody(rows, 1)));
    expect(second.rows).toHaveLength(CHUNK_SIZE);
    expect(second.rows[0]?.lineNo).toBe(2_001);
    expect(second.rows.at(-1)?.lineNo).toBe(4_000);
    expect(second.rows[0]).toEqual(rows[2_000]);
    expect(chunkBodySchema.parse(JSON.parse(chunkBody(rows, 2))).rows).toHaveLength(500);
  });

  it("trims raw snapshots, never mapped fields, when a full chunk would exceed 1 MiB", () => {
    const wide = Array.from({ length: CHUNK_SIZE }, (_, index) => row(index + 1, 20));
    expect(bytes(JSON.stringify({ rows: wide }))).toBeGreaterThan(MAX_CHUNK_BODY_BYTES);
    const body = chunkBody(wide, 0);
    expect(bytes(body)).toBeLessThanOrEqual(MAX_CHUNK_BODY_BYTES);
    const parsed = chunkBodySchema.parse(JSON.parse(body));
    expect(parsed.rows[5]).toMatchObject({ lineNo: 6, policyNumberRaw: "P-6", amountMinor: 100, kind: "renewal" });
    expect(Object.keys(parsed.rows[5]?.raw ?? {}).length).toBeLessThan(20);
    expect(Object.keys(parsed.rows[5]?.raw ?? {})[0]).toBe("Sloupec 1");
  });
});
