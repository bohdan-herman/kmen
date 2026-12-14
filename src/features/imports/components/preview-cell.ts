import type { PreviewRow } from "@/features/imports/parser";
import type { LineKind, MappedField } from "@/features/imports/schemas";
import { dateOf } from "@/shared/calendar-day";
import { formatDate, formatMoneyMinor, type UiLocale } from "@/shared/format";

/**
 * What the preview shows for a cell: the value as parsed (dates and money
 * formatted, the line kind named) — the check that nothing is uploaded the
 * user has not seen (04 §4, M9 review M2) — and the file's own cell, which
 * is shown beneath when it reads differently.
 */
export function previewCell(row: PreviewRow, field: MappedField, locale: UiLocale, kindName: (kind: LineKind) => string): { value: string; raw: string | null } {
  const raw = row.cells[field] ?? "";
  const parsed = row.parsed;
  let value: string | null = null;
  if (parsed !== null) {
    if (field === "amount") {
      value = formatMoneyMinor(parsed.amountMinor, locale);
    } else if (field === "premiumBase" && parsed.premiumBaseMinor !== undefined) {
      value = formatMoneyMinor(parsed.premiumBaseMinor, locale);
    } else if (field === "lineDate" && parsed.lineDate !== undefined) {
      value = formatDate(dateOf(parsed.lineDate), locale);
    } else if (field === "kind") {
      value = kindName(parsed.kind);
    }
  }
  if (value === null) {
    return { value: raw, raw: null };
  }
  const same = value.replace(/\s/g, "") === raw.replace(/\s/g, "");
  return { value, raw: same || raw === "" ? null : raw };
}
