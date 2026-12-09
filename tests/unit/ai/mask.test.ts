import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { isMasked, maskCell, suggestMappingRequestSchema } from "@/features/ai/schemas";

/** Shape-preserving masking (ADR 0012, T-AI-02): names and numbers never leave the tab. */

const ORG = "00000000-0000-4000-8000-000000000001";

describe("maskCell", () => {
  it("keeps the shape of names and policy numbers", () => {
    expect(maskCell("Novák Jan")).toBe("Aaaaa Aaa");
    expect(maskCell("LP-0012345/2")).toBe("AA-9999999/9");
    expect(maskCell("Horáková J.")).toBe("Aaaaaaaa A.");
    expect(maskCell("4512345")).toBe("9999999");
  });

  it("keeps amounts with decimals and dates, which carry the format", () => {
    expect(maskCell("1 234,50")).toBe("1 234,50");
    expect(maskCell("-1.234,50")).toBe("-1.234,50");
    expect(maskCell("812400.00")).toBe("812400.00");
    expect(maskCell("4.11.2026")).toBe("4.11.2026");
    expect(maskCell("2026-11-04")).toBe("2026-11-04");
  });

  it("always produces a cell the server accepts", () => {
    fc.assert(fc.property(fc.string({ maxLength: 60 }), (cell) => isMasked(maskCell(cell))));
  });
});

describe("isMasked and the request schema", () => {
  it("refuses a payload with an unmasked cell", () => {
    const masked = { orgId: ORG, headers: ["Pojistník", "Provize"], rows: [["Aaaaa Aaa", "1 234,50"]] };
    expect(suggestMappingRequestSchema.safeParse(masked).success).toBe(true);
    const leaked = { ...masked, rows: [["Novák Jan", "1 234,50"]] };
    const result = suggestMappingRequestSchema.safeParse(leaked);
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]).toMatchObject({ path: ["rows", 0, 0], message: "not_masked" });
    expect(isMasked("LP-0012345")).toBe(false);
  });

  it("bounds the payload: 40 columns, 12 rows, 120 characters", () => {
    const base = { orgId: ORG, headers: ["A"], rows: [] };
    expect(suggestMappingRequestSchema.safeParse({ ...base, headers: Array.from({ length: 41 }, () => "A") }).success).toBe(false);
    expect(suggestMappingRequestSchema.safeParse({ ...base, rows: Array.from({ length: 13 }, () => ["a"]) }).success).toBe(false);
    expect(suggestMappingRequestSchema.safeParse({ ...base, headers: ["A".repeat(121)] }).success).toBe(false);
    expect(suggestMappingRequestSchema.safeParse({ ...base, extra: true }).success).toBe(false);
  });
});
