import { statementLines } from "../../src/features/demo/seed/book.ts";
import { encodeWindows1250 } from "../../src/features/demo/seed/cp1250.ts";
import { DATES, formatAmount, xlsxBytes } from "../../src/features/demo/seed/statements.ts";

/**
 * Files that must not import — or must import with care (roadmap M2.1):
 * empty, BOM-less Windows-1250, a zip bomb, formula cells, too many rows, an
 * unknown layout, rows with errors, and things that are not spreadsheets.
 */
export interface EdgeFixture {
  fileName: string;
  bytes: Uint8Array;
  /** What the parser must answer: a failure code, or the status and counts of a parsed file. */
  expect:
    | { failure: "empty" | "unsupported" | "zip_too_large" | "too_many_sheets" | "too_many_rows" }
    | { status: "ready" | "needs_insurer" | "needs_mapping"; rowCount?: number; errorCount?: number; formulaCells?: number };
}

function csvLines(rows: readonly (readonly string[])[]): string {
  return `${rows.map((row) => row.join(";")).join("\r\n")}\r\n`;
}

// ── a hand-made zip whose central directory lies about its size ─────────────

function u16(value: number): number[] {
  return [value & 0xff, (value >>> 8) & 0xff];
}

function u32(value: number): number[] {
  return [value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, (value >>> 24) & 0xff];
}

/**
 * Stored (uncompressed) zip entries with the declared uncompressed sizes
 * given; the content is a few bytes each. Enough for the central-directory
 * guard to refuse before any inflating happens.
 */
export function zipWithDeclaredSizes(entries: readonly { name: string; declaredSize: number }[]): Uint8Array {
  const encoder = new TextEncoder();
  const local: number[] = [];
  const central: number[] = [];
  for (const entry of entries) {
    const name = [...encoder.encode(entry.name)];
    const offset = local.length;
    const data = [...encoder.encode("<x/>")];
    local.push(...u32(0x04034b50), ...u16(20), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(data.length), ...u32(entry.declaredSize), ...u16(name.length), ...u16(0), ...name, ...data);
    central.push(
      ...u32(0x02014b50), ...u16(20), ...u16(20), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0),
      ...u32(data.length), ...u32(entry.declaredSize), ...u16(name.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(offset),
      ...name,
    );
  }
  const end = [...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(entries.length), ...u16(entries.length), ...u32(central.length), ...u32(local.length), ...u16(0)];
  return Uint8Array.from([...local, ...central, ...end]);
}

// ── fixtures ────────────────────────────────────────────────────────────────

const ROS_HEADER = ["Číslo smlouvy", "Pojistník", "Produkt", "Datum", "Pojistné", "Částka", "Storno"];

/** The unseen layout of 04-screens §4.1: header on row 6, labels no synonym knows. */
export function unseenLayout(seed: number, month: string): Uint8Array {
  const lines = statementLines("LED", { seed, month, count: 120 });
  const style = { thousands: ".", decimal: ",", negative: "leading" } as const;
  return xlsxBytes([
    {
      name: "Výpis",
      rows: [
        ["Export provizí"],
        ["Zpracováno automaticky"],
        [],
        [`Měsíc: ${DATES.monthSlashYear(`${month}-01`)}`],
        [],
        ["Ident.", "Osoba", "Suma", "Druh řádku", "Den", "Poznámka"],
        ...lines.map((line) => [
          line.policyNumber,
          line.clientName,
          formatAmount(line.amountMinor, style),
          line.kind === "clawback" ? "S" : "N",
          DATES.iso(line.lineDate),
          "",
        ]),
      ],
    },
  ]);
}

export function edgeFixtures(seed: number, month: string): EdgeFixture[] {
  const ros = statementLines("ROS", { seed, month, count: 40 });
  const rosRows = ros.map((line) => [
    line.policyNumber,
    line.clientName,
    line.product,
    DATES.dmyPadded(line.lineDate),
    formatAmount(line.premiumMinor, { thousands: "", decimal: ",", negative: "leading" }),
    formatAmount(Math.abs(line.amountMinor), { thousands: "", decimal: ",", negative: "leading" }),
    line.kind === "clawback" ? "A" : "N",
  ]);
  // Two broken rows, as in the prototype: a letter O for a zero, and no policy number.
  const withErrors = [...rosRows];
  withErrors.splice(5, 0, ["R-77034410", "Novák Bohumil", "POV", DATES.dmyPadded(`${month}-12`), "1029,00", "123,4O", "N"]);
  withErrors.splice(20, 0, ["", "Fiala Radek", "POV", DATES.dmyPadded(`${month}-14`), "402,00", "48,24", "N"]);

  const formulaRows = statementLines("HOR", { seed, month, count: 12 });
  const formulas = xlsxBytes([
    {
      name: "Výpis",
      rows: [
        ["Číslo smlouvy", "Klient", "Produkt", "Typ", "Datum", "Pojistné", "Provize"],
        ...formulaRows.map((line, index) => [
          line.policyNumber,
          line.clientName,
          line.product,
          "N",
          DATES.excel(line.lineDate),
          line.premiumMinor / 100,
          { formula: `F${index + 2}*0.1`, value: Math.round(line.premiumMinor / 10) / 100 },
        ]),
      ],
    },
  ]);

  const first = statementLines("PRI", { seed, month, count: 1 })[0];
  const header = "Číslo smlouvy;Pojistník;Produkt;Období;Pojistné;Provize\r\n";
  const row = `${first?.policyNumber ?? "P 2024 000001"};Novák Tomáš;POV;${DATES.monthSlashYear(`${month}-01`)};1000,5;120,5\r\n`;

  return [
    { fileName: "empty.csv", bytes: new Uint8Array(0), expect: { failure: "empty" } },
    { fileName: "header-only.csv", bytes: encodeWindows1250(csvLines([ROS_HEADER])), expect: { status: "ready", rowCount: 0, errorCount: 0 } },
    {
      fileName: "Rosnicka_bez-BOM.csv",
      bytes: encodeWindows1250(csvLines([ROS_HEADER, ...rosRows])),
      expect: { status: "ready", rowCount: ros.length, errorCount: 0 },
    },
    {
      fileName: "Rosnicka_chyby.csv",
      bytes: encodeWindows1250(csvLines([ROS_HEADER, ...withErrors])),
      expect: { status: "ready", rowCount: ros.length, errorCount: 2 },
    },
    { fileName: "vzorce.xlsx", bytes: formulas, expect: { status: "ready", rowCount: formulaRows.length, errorCount: 0, formulaCells: formulaRows.length } },
    { fileName: "UNSEEN_LAYOUT.xlsx", bytes: unseenLayout(seed, month), expect: { status: "needs_mapping" } },
    {
      fileName: "zip-bomb.xlsx",
      bytes: zipWithDeclaredSizes([
        { name: "[Content_Types].xml", declaredSize: 1_000 },
        { name: "xl/worksheets/sheet1.xml", declaredSize: 200 * 1024 * 1024 },
      ]),
      expect: { failure: "zip_too_large" },
    },
    {
      fileName: "too-many-sheets.xlsx",
      bytes: zipWithDeclaredSizes(Array.from({ length: 51 }, (_, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, declaredSize: 100 }))),
      expect: { failure: "too_many_sheets" },
    },
    { fileName: "too-many-rows.csv", bytes: new TextEncoder().encode(header + row.repeat(200_001)), expect: { failure: "too_many_rows" } },
    { fileName: "max-rows.csv", bytes: new TextEncoder().encode(header + row.repeat(200_000)), expect: { status: "ready", rowCount: 200_000, errorCount: 0 } },
    { fileName: "legacy.xls", bytes: Uint8Array.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0, 0, 0]), expect: { failure: "unsupported" } },
    { fileName: "statement.pdf", bytes: Uint8Array.from([...new TextEncoder().encode("%PDF-1.7\n"), 0, 1, 2, 3]), expect: { failure: "unsupported" } },
  ];
}
