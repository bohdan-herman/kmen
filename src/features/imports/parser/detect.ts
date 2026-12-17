import { labelKey, type MappingSpec } from "@/features/imports/schemas";

import { headerLabels } from "./header";
import type { InsurerHint, SheetData, TemplateCandidate } from "./types";

/** The sheets a spec reads, in workbook order. */
export function sheetsFor(sheets: readonly SheetData[], spec: MappingSpec): SheetData[] {
  switch (spec.sheets.mode) {
    case "first":
      return sheets.slice(0, 1);
    case "all":
      return sheets.filter((sheet) => sheet.rows.length > 0);
    case "named": {
      const name = labelKey(spec.sheets.name);
      return sheets.filter((sheet) => labelKey(sheet.name) === name);
    }
  }
}

/** True when every column the spec maps is in this sheet's header. */
export function headerFits(sheet: SheetData, spec: MappingSpec): boolean {
  const present = new Set(headerLabels(sheet, { row: spec.headerRow, rows: spec.headerRows }).map(labelKey));
  return Object.values(spec.columns).every((label) => present.has(labelKey(label)));
}

/** Words of a name worth looking for in a file name (`Lipová pojišťovna, a.s.` → `lipova`). */
function nameWords(name: string): string[] {
  return labelKey(name)
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length >= 4 && !["pojistovna", "life"].includes(word));
}

/** The insurer a file name points at (`Lipova_2026-11.xlsx`, `LIP-11.csv`), if exactly one does. */
export function insurerFromFileName(fileName: string, insurers: readonly InsurerHint[]): string | null {
  const key = labelKey(fileName);
  const words = new Set(key.split(/[^a-z0-9]+/));
  const hits = insurers.filter(
    (insurer) => words.has(insurer.shortCode.toLowerCase()) || nameWords(insurer.name).some((word) => key.includes(word)),
  );
  return hits.length === 1 ? (hits[0]?.id ?? null) : null;
}

/**
 * The saved layout this file follows (04-screens §4 "detection"): every
 * sheet the template reads has all its mapped columns at the template's
 * header row, and CSV templates only fit CSV files. Most mapped columns wins;
 * a tie goes to the insurer named in the file name, then to the newest version.
 */
export function detectTemplate(
  sheets: readonly SheetData[],
  fileKind: "xlsx" | "csv",
  candidates: readonly TemplateCandidate[],
  hintedInsurerId: string | null,
): TemplateCandidate | null {
  const fitting = candidates.filter((candidate) => {
    if ((candidate.spec.csv !== undefined) !== (fileKind === "csv")) {
      return false;
    }
    const selected = sheetsFor(sheets, candidate.spec);
    return selected.length > 0 && selected.every((sheet) => headerFits(sheet, candidate.spec));
  });
  const ranked = fitting.toSorted(
    (a, b) =>
      Object.keys(b.spec.columns).length - Object.keys(a.spec.columns).length ||
      Number(b.insurerId === hintedInsurerId) - Number(a.insurerId === hintedInsurerId) ||
      b.version - a.version,
  );
  return ranked[0] ?? null;
}
