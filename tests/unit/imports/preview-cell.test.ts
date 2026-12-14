import { describe, expect, it } from "vitest";

import { previewCell } from "@/features/imports/components/preview-cell";
import type { PreviewRow } from "@/features/imports/parser";

/** The import preview shows parsed values with the file's cell beneath (04 §4, M9 review M2). */

const plain = (text: string) => text.replace(/[  ]/g, " ");
const kindName = (kind: string) => (kind === "acquisition" ? "získatelská" : kind);

function row(cells: PreviewRow["cells"], parsed: PreviewRow["parsed"]): PreviewRow {
  return { sheet: "List1", sourceRow: 2, cells, parsed, error: null, formula: false };
}

describe("previewCell", () => {
  const line = row(
    { policyNumber: "1973461", lineDate: "46345", premiumBase: "1651.42", amount: "28.22", kind: "Z", clientName: "Novák Jan" },
    { kind: "acquisition", amountMinor: 2_822, premiumBaseMinor: 165_142, lineDate: "2026-11-19" },
  );

  it("formats an Excel serial date and keeps the serial as the raw value", () => {
    const cell = previewCell(line, "lineDate", "cs", kindName);
    expect(plain(cell.value)).toBe("19. 11. 2026");
    expect(cell.raw).toBe("46345");
  });

  it("formats premium and amount as money in the UI language", () => {
    expect(plain(previewCell(line, "premiumBase", "cs", kindName).value)).toBe("1 651,42 Kč");
    expect(previewCell(line, "premiumBase", "cs", kindName).raw).toBe("1651.42");
    expect(plain(previewCell(line, "amount", "en", kindName).value)).toBe("CZK 28.22");
  });

  it("names the line kind and shows the file's code beneath", () => {
    expect(previewCell(line, "kind", "cs", kindName)).toEqual({ value: "získatelská", raw: "Z" });
  });

  it("leaves text fields as written, without a second line", () => {
    expect(previewCell(line, "clientName", "cs", kindName)).toEqual({ value: "Novák Jan", raw: null });
    expect(previewCell(line, "policyNumber", "cs", kindName)).toEqual({ value: "1973461", raw: null });
  });

  it("drops the raw line when it reads the same as the parsed value", () => {
    const same = row({ amount: "1 651,42 Kč" }, { kind: "renewal", amountMinor: 165_142 });
    expect(previewCell(same, "amount", "cs", kindName).raw).toBeNull();
  });

  it("shows an error row's cells as written", () => {
    const broken = row({ amount: "12,3O" }, null);
    expect(previewCell(broken, "amount", "cs", kindName)).toEqual({ value: "12,3O", raw: null });
  });
});
