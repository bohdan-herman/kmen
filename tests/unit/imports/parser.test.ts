import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { readCsv } from "@/features/imports/parser/csv-reader";
import { decodeText } from "@/features/imports/parser/decode";
import { detectTemplate, insurerFromFileName } from "@/features/imports/parser/detect";
import { guessHeader, headerLabels, locateHeader } from "@/features/imports/parser/header";
import { mapRows } from "@/features/imports/parser/map-rows";
import { sniff } from "@/shared/file-sniff";
import { suggestColumns } from "@/features/imports/parser/synonyms";
import type { CellValue, SheetData, TemplateCandidate } from "@/features/imports/parser/types";
import { checkZip } from "@/features/imports/parser/zip-guard";
import { type MappingSpec, mappingSpecSchema, MAX_RAW_CHARS } from "@/features/imports/schemas";

import { encodeWindows1250 } from "../../../src/features/demo/seed/cp1250.ts";
import { zipWithDeclaredSizes } from "../../../scripts/seed/edge-cases.ts";
import { xlsxBytes } from "../../../src/features/demo/seed/statements.ts";

function sheet(rows: CellValue[][], merges: SheetData["merges"] = [], name = "List1"): SheetData {
  return { name, rows, merges, formulaCells: new Set() };
}

const SPEC: MappingSpec = {
  version: 1,
  sheets: { mode: "first" },
  headerRow: 1,
  headerRows: 1,
  columns: { policyNumber: "Číslo smlouvy", amount: "Provize", lineDate: "Datum" },
  decimal: ",",
  dates: "d.m.yyyy",
  kind: { source: "sign" },
  skipPrefixes: ["Celkem", "Součet"],
};

describe("sniff (T-IN-10: type by magic bytes, never by extension)", () => {
  it("tells XLSX, text, legacy binaries and empty files apart", () => {
    expect(sniff(new Uint8Array(0))).toBe("empty");
    expect(sniff(xlsxBytes([{ name: "A", rows: [["x"]] }]))).toBe("xlsx");
    expect(sniff(new TextEncoder().encode("a;b\r\n1;2"))).toBe("csv");
    expect(sniff(encodeWindows1250("Číslo;Částka\r\n"))).toBe("csv");
    expect(sniff(Uint8Array.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))).toBe("unsupported");
    expect(sniff(Uint8Array.from([0x25, 0x50, 0x44, 0x46, 0x00, 0x01]))).toBe("unsupported");
  });
});

describe("decodeText (ADR 0008)", () => {
  const czech = "Příliš žluťoučký kůň úpěl ďábelské ódy";

  it("uses UTF-8 after a BOM and strips it", () => {
    const bytes = new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode(czech)]);
    expect(decodeText(bytes)).toEqual({ text: czech, encoding: "utf-8", guessed: false });
  });

  it("falls back to Windows-1250 when the bytes are not UTF-8, and says it guessed", () => {
    expect(decodeText(encodeWindows1250(czech))).toEqual({ text: czech, encoding: "windows-1250", guessed: true });
  });

  it("honours an override", () => {
    expect(decodeText(encodeWindows1250(czech), "windows-1250")).toEqual({ text: czech, encoding: "windows-1250", guessed: false });
  });

  it("round-trips any Windows-1250 text", () => {
    const alphabet = [..."aábcčdďeéěfghiíjklmnňoópqrřsštťuúůvwxyýzžAÁČĎÉĚÍŇÓŘŠŤÚŮÝŽ 0123456789;.,-"];
    fc.assert(
      fc.property(fc.array(fc.constantFrom(...alphabet), { minLength: 1, maxLength: 80 }), (chars) => {
        const text = chars.join("");
        expect(decodeText(encodeWindows1250(text), "windows-1250").text).toBe(text);
      }),
    );
  });
});

describe("checkZip (T-IN-10)", () => {
  it("accepts a real workbook and reports its size", () => {
    const check = checkZip(xlsxBytes([{ name: "A", rows: [["x", 1]] }]));
    expect(check.ok).toBe(true);
    if (check.ok) expect(check.sheets).toBe(1);
  });

  it("refuses archives declaring more than 150 MiB before inflating anything", () => {
    expect(checkZip(zipWithDeclaredSizes([{ name: "xl/worksheets/sheet1.xml", declaredSize: 151 * 1024 * 1024 }]))).toEqual({ ok: false, code: "zip_too_large" });
  });

  it("refuses more than 50 worksheets", () => {
    const entries = Array.from({ length: 51 }, (_, i) => ({ name: `xl/worksheets/sheet${i}.xml`, declaredSize: 10 }));
    expect(checkZip(zipWithDeclaredSizes(entries))).toEqual({ ok: false, code: "too_many_sheets" });
  });

  it("refuses truncated or random bytes", () => {
    const good = xlsxBytes([{ name: "A", rows: [["x"]] }]);
    expect(checkZip(good.slice(0, good.length - 30))).toEqual({ ok: false, code: "zip_invalid" });
    fc.assert(
      fc.property(fc.uint8Array({ maxLength: 512 }), (bytes) => {
        expect(checkZip(bytes).ok).toBe(false);
      }),
    );
  });
});

describe("readCsv", () => {
  it("guesses `;` when amounts carry decimal commas, even with a blank line among the first rows", () => {
    // Mlýnská's layout: a blank separator line had made `,` look like the more consistent delimiter.
    const text = ["Číslo smlouvy;Pojistník;Provize", "512-328-280;Zelenka Tomáš;1 301,51 Kč", "", "920-227-730;Zipetrans a.s.;64,74 Kč", "368-980-692;Marek Jiří;913,51 Kč"].join("\r\n");
    const csv = readCsv(text, undefined, 100);
    expect(csv.delimiter).toBe(";");
    expect(csv.sheet.rows).toEqual([
      ["Číslo smlouvy", "Pojistník", "Provize"],
      ["512-328-280", "Zelenka Tomáš", "1 301,51 Kč"],
      [null],
      ["920-227-730", "Zipetrans a.s.", "64,74 Kč"],
      ["368-980-692", "Marek Jiří", "913,51 Kč"],
    ]);
  });

  it("keeps a delimiter the template names", () => {
    expect(readCsv("a,b;c\n1,2;3", ";", 10).sheet.rows).toEqual([["a,b", "c"], ["1,2", "3"]]);
  });
});

describe("header", () => {
  const lipova = sheet(
    [
      ["Lipová pojišťovna, a.s."],
      ["Provizní výpis"],
      [],
      ["Smlouva", null, "Produkt", "Provize"],
      ["Číslo", "Pojistník", null, null],
      ["0012345", "Nováková Jana", "POV", 120.5],
    ],
    [
      { s: { r: 3, c: 0 }, e: { r: 3, c: 1 } },
      { s: { r: 3, c: 2 }, e: { r: 4, c: 2 } },
      { s: { r: 3, c: 3 }, e: { r: 4, c: 3 } },
    ],
  );

  it("joins a merged two-row header into `group / label`", () => {
    expect(headerLabels(lipova, { row: 4, rows: 2 })).toEqual(["Smlouva / Číslo", "Smlouva / Pojistník", "Produkt", "Provize"]);
  });

  it("finds a header below a title block", () => {
    expect(locateHeader(lipova)).toEqual({ row: 4, rows: 2 });
    expect(locateHeader(sheet([["Výpis"], [], ["Číslo smlouvy", "Pojistník", "Provize"], ["1", "A", 1]]))).toEqual({ row: 3, rows: 1 });
  });

  it("returns nothing for rows that name fewer than two fields, and guesses the first wide text row instead", () => {
    const unknown = sheet([["Export"], [], ["Ident.", "Osoba", "Suma"], ["A1", "B", 5]]);
    expect(locateHeader(unknown)).toBeNull();
    expect(guessHeader(unknown)).toEqual({ row: 3, rows: 1 });
    expect(guessHeader(sheet([[1, 2, 3]]))).toBeNull();
  });
});

describe("suggestColumns (04-screens §4.1)", () => {
  it("maps Czech and English labels, each label once", () => {
    expect(suggestColumns(["Č. smlouvy", "Klient", "Výše provize", "Datum platby", "Storno (A/N)"])).toEqual({
      policyNumber: "Č. smlouvy",
      clientName: "Klient",
      amount: "Výše provize",
      lineDate: "Datum platby",
      clawbackFlag: "Storno (A/N)",
    });
    expect(suggestColumns(["Policy number", "Policyholder", "Commission", "Date"])).toEqual({
      policyNumber: "Policy number",
      clientName: "Policyholder",
      amount: "Commission",
      lineDate: "Date",
    });
  });

  it("prefers the exact label over one that only contains the words", () => {
    expect(suggestColumns(["Typ provize", "Provize"]).amount).toBe("Provize");
  });
});

describe("insurerFromFileName", () => {
  const insurers = [
    { id: "lip", name: "Lipová pojišťovna, a.s.", shortCode: "LIP" },
    { id: "sed", name: "Sedmikráska Life, a.s.", shortCode: "SED" },
  ];

  it.each([
    ["Lipova_2026-11.xlsx", "lip"],
    ["LIP-11.csv", "lip"],
    ["SedmikraskaLife_2026_11.xlsx", "sed"],
    ["vypis-listopad.csv", null],
    ["Lipova+Sedmikraska.zip", null],
  ])("%s → %s", (fileName, id) => {
    expect(insurerFromFileName(fileName, insurers)).toBe(id);
  });
});

describe("detectTemplate", () => {
  const candidate = (id: string, insurerId: string, columns: MappingSpec["columns"], version = 1, csv = false): TemplateCandidate => ({
    templateId: id,
    insurerId,
    name: id,
    version,
    spec: { ...SPEC, columns, ...(csv ? { csv: { delimiter: ";", encoding: "utf-8" } } : {}) },
  });
  const data = [sheet([["Číslo smlouvy", "Datum", "Provize"], ["1", "1.11.2026", "5"]])];

  it("picks the template mapping the most columns that are all present", () => {
    const narrow = candidate("narrow", "a", { policyNumber: "Číslo smlouvy", amount: "Provize" });
    const wide = candidate("wide", "b", { policyNumber: "Číslo smlouvy", amount: "Provize", lineDate: "Datum" });
    const missing = candidate("missing", "c", { policyNumber: "Číslo smlouvy", amount: "Provize", lineDate: "Datum", clientName: "Pojistník" });
    expect(detectTemplate(data, "xlsx", [narrow, wide, missing], null)?.templateId).toBe("wide");
  });

  it("breaks ties by the insurer in the file name, then by the newest version", () => {
    const columns = { policyNumber: "Číslo smlouvy", amount: "Provize" };
    const a1 = candidate("a1", "a", columns, 1);
    const a2 = candidate("a2", "a", columns, 2);
    const b = candidate("b", "b", columns, 3);
    expect(detectTemplate(data, "xlsx", [a1, a2, b], "a")?.templateId).toBe("a2");
    expect(detectTemplate(data, "xlsx", [a1, a2, b], null)?.templateId).toBe("b");
  });

  it("never applies a CSV template to a workbook or the reverse", () => {
    const csv = candidate("csv", "a", { policyNumber: "Číslo smlouvy", amount: "Provize" }, 1, true);
    expect(detectTemplate(data, "xlsx", [csv], null)).toBeNull();
  });
});

describe("mapRows", () => {
  it("skips blank rows and footers, numbers lines and sums amounts", () => {
    const data = sheet([["Číslo smlouvy", "Datum", "Provize"], ["A1", "1.11.2026", "100,50"], [], [null, "", null], ["B2", "2.11.2026", "-20"], ["Celkem", null, "80,50"]]);
    const result = mapRows([data], SPEC, 100);
    if (!result.ok) throw new Error(result.code);
    expect(result.value.rows.map(({ lineNo, policyNumberRaw, amountMinor, kind, lineDate }) => ({ lineNo, policyNumberRaw, amountMinor, kind, lineDate }))).toEqual([
      { lineNo: 1, policyNumberRaw: "A1", amountMinor: 10_050, kind: "renewal", lineDate: "2026-11-01" },
      { lineNo: 2, policyNumberRaw: "B2", amountMinor: -2_000, kind: "clawback", lineDate: "2026-11-02" },
    ]);
    expect(result.value.amountTotalMinor).toBe(8_050);
  });

  it("negates flagged clawbacks and reads kind codes", () => {
    const flag: MappingSpec = { ...SPEC, columns: { ...SPEC.columns, clawbackFlag: "Storno" }, kind: { source: "flag", yes: ["A"] } };
    const flagged = mapRows([sheet([["Číslo smlouvy", "Datum", "Provize", "Storno"], ["A1", "", "50", "A"], ["A2", "", "50", "n"]])], flag, 10);
    if (!flagged.ok) throw new Error(flagged.code);
    expect(flagged.value.rows.map((row) => [row.kind, row.amountMinor])).toEqual([
      ["clawback", -5_000],
      ["renewal", 5_000],
    ]);

    const coded: MappingSpec = { ...SPEC, columns: { ...SPEC.columns, kind: "Typ" }, kind: { source: "column", codes: { Z: "acquisition", S: "clawback" } } };
    const result = mapRows([sheet([["Číslo smlouvy", "Datum", "Provize", "Typ"], ["A1", "", "50", "z"], ["A2", "", "50", "X"]])], coded, 10);
    if (!result.ok) throw new Error(result.code);
    expect(result.value.rows[0]?.kind).toBe("acquisition");
    expect(result.value.errors[0]).toMatchObject({ sourceRow: 3, field: "kind", code: "kind_unknown", value: "X" });
  });

  it.each<[CellValue[], string, string]>([
    [["", "", "5"], "policyNumber", "policy_missing"],
    [["x".repeat(61), "", "5"], "policyNumber", "policy_too_long"],
    [["---", "", "5"], "policyNumber", "policy_invalid"],
    [["A1", "", ""], "amount", "amount_missing"],
    [["A1", "", "12,x"], "amount", "amount_invalid"],
    [["A1", "", "100 000 000,00"], "amount", "amount_out_of_range"],
    [["A1", "31.2.2026", "5"], "lineDate", "date_invalid"],
  ])("reports %j as %s / %s and does not import it", (cells, field, code) => {
    const result = mapRows([sheet([["Číslo smlouvy", "Datum", "Provize"], cells])], SPEC, 10);
    if (!result.ok) throw new Error(result.code);
    expect(result.value.rows).toHaveLength(0);
    expect(result.value.errorCount).toBe(1);
    expect(result.value.errors[0]).toMatchObject({ sourceRow: 2, field, code });
  });

  it("refuses a sheet whose header lacks a mapped column, and too many rows", () => {
    expect(mapRows([sheet([["Číslo smlouvy", "Částka"]])], SPEC, 10)).toEqual({ ok: false, code: "header_mismatch" });
    const many = sheet([["Číslo smlouvy", "Datum", "Provize"], ...Array.from({ length: 11 }, (_, i): CellValue[] => [`A${i}`, "", "1"])]);
    expect(mapRows([many], SPEC, 10)).toEqual({ ok: false, code: "too_many_rows" });
  });

  it("keeps the raw cells of a line within 2 KB", () => {
    const wide = sheet([
      ["Číslo smlouvy", "Datum", "Provize", ...Array.from({ length: 30 }, (_, i) => `Poznámka ${i}`)],
      ["A1", "", "5", ...Array.from({ length: 30 }, () => "x".repeat(300))],
    ]);
    const result = mapRows([wide], SPEC, 10);
    if (!result.ok) throw new Error(result.code);
    expect(JSON.stringify(result.value.rows[0]?.raw).length).toBeLessThanOrEqual(MAX_RAW_CHARS);
    expect(result.value.rows[0]?.raw["Číslo smlouvy"]).toBe("A1");
  });
});

describe("mappingSpecSchema", () => {
  it("accepts every seed template shape and rejects a spec without the required columns", () => {
    expect(mappingSpecSchema.safeParse(SPEC).success).toBe(true);
    expect(mappingSpecSchema.safeParse({ ...SPEC, columns: { policyNumber: "Číslo smlouvy" } }).success).toBe(false);
  });

  it("rejects a kind column without codes and two fields on one label", () => {
    expect(mappingSpecSchema.safeParse({ ...SPEC, kind: { source: "column", codes: { Z: "acquisition" } } }).success).toBe(false);
    expect(mappingSpecSchema.safeParse({ ...SPEC, columns: { policyNumber: "Provize", amount: "Provize" } }).success).toBe(false);
  });

  it("refuses unknown keys (a template is data, never code)", () => {
    expect(mappingSpecSchema.safeParse({ ...SPEC, script: "alert(1)" }).success).toBe(false);
  });
});
