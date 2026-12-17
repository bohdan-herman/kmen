import * as XLSX from "xlsx";

import { statementLines, type SeedLine } from "./book.ts";
import { encodeWindows1250 } from "./cp1250.ts";
import { insurer, type InsurerCode } from "./insurers.ts";

/**
 * Renders statement lines in each fictional insurer's own layout (docs/04
 * §4): XLSX with title blocks and merged headers, CSV in UTF-8 (with or
 * without BOM) or Windows-1250, Czech, English and Excel number and date
 * conventions, footers and subtotals. What a correct parser must read back
 * is returned with the bytes.
 */
export interface StatementFixture {
  code: InsurerCode;
  fileName: string;
  fileKind: "xlsx" | "csv";
  bytes: Uint8Array;
  /** The lines in the order they appear in the file. */
  lines: SeedLine[];
  rowCount: number;
  amountTotalMinor: number;
}

export const PRODUCT_NAMES: Readonly<Record<string, string>> = {
  POV: "Povinné ručení",
  HAV: "Havarijní pojištění",
  DOM: "Majetek; domácnost",
  MAJ: "Majetek; nemovitost",
  ODP: "Odpovědnost",
  PODN: "Podnikatelé",
  CEST: "Cestovní pojištění",
  URAZ: "Úrazové pojištění",
  ZIV: "Životní pojištění",
};

const MONTH_NAMES = ["leden", "únor", "březen", "duben", "květen", "červen", "červenec", "srpen", "září", "říjen", "listopad", "prosinec"];

// ── number and date formats ─────────────────────────────────────────────────

interface AmountStyle {
  thousands: string;
  decimal: "," | ".";
  negative: "leading" | "trailing" | "parens";
  suffix?: string;
  /** `1234,5` instead of `1234,50` when the last digit is zero. */
  trimZero?: boolean;
}

export function formatAmount(minor: number, style: AmountStyle): string {
  const absolute = Math.abs(minor);
  const whole = String(Math.floor(absolute / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, style.thousands);
  let fraction = String(absolute % 100).padStart(2, "0");
  if (style.trimZero === true && fraction.endsWith("0")) {
    fraction = fraction.slice(0, 1);
  }
  const body = `${whole}${style.decimal}${fraction}`;
  const signed = minor >= 0 ? body : style.negative === "leading" ? `-${body}` : style.negative === "trailing" ? `${body}-` : `(${body})`;
  return style.suffix === undefined ? signed : `${signed} ${style.suffix}`;
}

function dateParts(iso: string): [string, string, string] {
  const [year = "", month = "", day = ""] = iso.split("-");
  return [year, month, day];
}

export const DATES = {
  dmyLoose: (iso: string) => {
    const [y, m, d] = dateParts(iso);
    return `${Number(d)}.${Number(m)}.${y}`;
  },
  dmyPadded: (iso: string) => {
    const [y, m, d] = dateParts(iso);
    return `${d}.${m}.${y}`;
  },
  dmyShort: (iso: string) => {
    const [y, m, d] = dateParts(iso);
    return `${d}.${m}.${y.slice(2)}`;
  },
  iso: (iso: string) => iso,
  monthSlashYear: (iso: string) => {
    const [y, m] = dateParts(iso);
    return `${m}/${y}`;
  },
  /** Days since 1899-12-30 (Excel's serial date). */
  excel: (iso: string) => (Date.parse(`${iso}T00:00:00Z`) - Date.UTC(1899, 11, 30)) / 86_400_000,
} as const;

function lastDayOf(month: string): string {
  const [year, monthNumber] = month.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(year, monthNumber, 0)).toISOString().slice(0, 10);
}

// ── writers ─────────────────────────────────────────────────────────────────

function csvField(value: string, delimiter: string): string {
  return value.includes(delimiter) || value.includes('"') || value.includes("\n") ? `"${value.replaceAll('"', '""')}"` : value;
}

function csvText(rows: readonly (readonly string[])[], delimiter: string): string {
  return `${rows.map((row) => row.map((cell) => csvField(cell, delimiter)).join(delimiter)).join("\r\n")}\r\n`;
}

const UTF8_BOM = Uint8Array.of(0xef, 0xbb, 0xbf);

function utf8(text: string, bom: boolean): Uint8Array {
  const body = new TextEncoder().encode(text);
  if (!bom) {
    return body;
  }
  const bytes = new Uint8Array(UTF8_BOM.length + body.length);
  bytes.set(UTF8_BOM);
  bytes.set(body, UTF8_BOM.length);
  return bytes;
}

type Cell = string | number | { formula: string; value: number } | null;

interface SheetSpec {
  name: string;
  rows: Cell[][];
  merges?: XLSX.Range[];
  /** 0-based columns that hold Excel date serials. */
  dateColumns?: number[];
}

/** A workbook from rows; formula cells carry their cached value (SheetJS writes both). */
export function xlsxBytes(sheets: readonly SheetSpec[]): Uint8Array {
  const workbook = XLSX.utils.book_new();
  for (const sheet of sheets) {
    const plain = sheet.rows.map((row) => row.map((cell) => (cell !== null && typeof cell === "object" ? cell.value : cell)));
    const worksheet = XLSX.utils.aoa_to_sheet(plain);
    sheet.rows.forEach((row, r) =>
      row.forEach((cell, c) => {
        const address = XLSX.utils.encode_cell({ r, c });
        if (cell !== null && typeof cell === "object") {
          worksheet[address] = { t: "n", v: cell.value, f: cell.formula };
        } else if (typeof cell === "number" && sheet.dateColumns?.includes(c) === true && worksheet[address] !== undefined) {
          worksheet[address].z = "d.m.yyyy";
        }
      }),
    );
    if (sheet.merges !== undefined) {
      worksheet["!merges"] = sheet.merges;
    }
    XLSX.utils.book_append_sheet(workbook, worksheet, sheet.name);
  }
  return new Uint8Array(XLSX.write(workbook, { type: "array", bookType: "xlsx", compression: true }) as ArrayBuffer);
}

const minorToNumber = (minor: number) => minor / 100;

function sum(lines: readonly SeedLine[]): number {
  return lines.reduce((total, line) => total + line.amountMinor, 0);
}

function monthLabel(month: string): string {
  const [year, monthNumber] = month.split("-").map(Number) as [number, number];
  return `${MONTH_NAMES[monthNumber - 1] ?? ""} ${year}`;
}

function compact(month: string): string {
  return month.replace("-", "");
}

function fixture(code: InsurerCode, fileName: string, fileKind: "xlsx" | "csv", bytes: Uint8Array, lines: SeedLine[]): StatementFixture {
  return { code, fileName, fileKind, bytes, lines, rowCount: lines.length, amountTotalMinor: sum(lines) };
}

const KIND_CODES_HOR = { acquisition: "Z", renewal: "N", clawback: "S" } as const;
const KIND_NAMES_SED = { acquisition: "Získatelská", renewal: "Následná", clawback: "Storno" } as const;

/** Prints `lines` in `code`'s layout for `month` (the demo job passes the book's lines). */
export function renderStatement(code: InsurerCode, month: string, lines: SeedLine[]): StatementFixture {
  switch (code) {
    case "LIP": {
      const rows: Cell[][] = [
        ["Lipová pojišťovna, a.s."],
        [`Provizní výpis za ${monthLabel(month)}`],
        ["Zprostředkovatel: Javor & Partneři s.r.o."],
        ["Smlouva", null, "Produkt", "Datum", "Pojistné", "Provize"],
        ["Číslo", "Pojistník", null, null, null, null],
        ...lines.map((line): Cell[] => [
          line.policyNumber,
          line.clientName,
          line.product,
          DATES.excel(line.lineDate),
          minorToNumber(line.premiumMinor),
          minorToNumber(line.amountMinor),
        ]),
      ];
      const last = rows.length;
      rows.push(["Celkem", null, null, null, null, { formula: `SUM(F6:F${last})`, value: minorToNumber(sum(lines)) }]);
      const merges = [
        { s: { r: 3, c: 0 }, e: { r: 3, c: 1 } },
        ...[2, 3, 4, 5].map((c) => ({ s: { r: 3, c }, e: { r: 4, c } })),
      ];
      return fixture(code, `Lipova_${month}.xlsx`, "xlsx", xlsxBytes([{ name: "Provize", rows, merges, dateColumns: [3] }]), lines);
    }
    case "VLT": {
      const style: AmountStyle = { thousands: " ", decimal: ",", negative: "leading" };
      const rows = [
        ["Číslo smlouvy", "Pojistník", "Produkt", "Datum", "Pojistné", "Provize"],
        ...lines.map((line) => [
          line.policyNumber,
          line.clientName,
          PRODUCT_NAMES[line.product] ?? line.product,
          DATES.dmyLoose(line.lineDate),
          formatAmount(line.premiumMinor, style),
          formatAmount(line.amountMinor, style),
        ]),
      ];
      const [year, monthNumber] = month.split("-");
      return fixture(code, `Vltavin_${monthNumber}_${year}.csv`, "csv", utf8(csvText(rows, ";"), true), lines);
    }
    case "ROS": {
      const style: AmountStyle = { thousands: "", decimal: ",", negative: "leading" };
      const rows = [
        ["Číslo smlouvy", "Pojistník", "Produkt", "Datum", "Pojistné", "Částka", "Storno"],
        // Clawbacks: a positive amount with the Storno flag (docs/04 §4).
        ...lines.map((line) => [
          line.policyNumber,
          line.clientName,
          line.product,
          DATES.dmyPadded(line.lineDate),
          formatAmount(line.premiumMinor, style),
          formatAmount(Math.abs(line.amountMinor), style),
          line.kind === "clawback" ? "A" : "N",
        ]),
        ["Celkem", "", "", "", "", formatAmount(lines.reduce((total, line) => total + Math.abs(line.amountMinor), 0), style), ""],
      ];
      return fixture(code, `Rosnicka_${month}.csv`, "csv", encodeWindows1250(csvText(rows, ";")), lines);
    }
    case "HOR": {
      const rows: Cell[][] = [
        ["Číslo smlouvy", "Klient", "Produkt", "Typ", "Datum", "Pojistné", "Provize"],
        ...lines.map((line): Cell[] => [
          line.policyNumber,
          line.clientName,
          line.product,
          KIND_CODES_HOR[line.kind],
          DATES.excel(line.lineDate),
          minorToNumber(line.premiumMinor),
          minorToNumber(line.amountMinor),
        ]),
      ];
      return fixture(code, `Horal_${monthLabel(month).split(" ")[0] ?? month}.xlsx`, "xlsx", xlsxBytes([{ name: "Výpis", rows, dateColumns: [4] }]), lines);
    }
    case "BRZ": {
      const style: AmountStyle = { thousands: "", decimal: ".", negative: "parens" };
      const rows = [
        ["Policy number", "Policyholder", "Product", "Date", "Premium", "Commission"],
        ...lines.map((line) => [
          line.policyNumber,
          line.clientName,
          line.product,
          DATES.iso(line.lineDate),
          formatAmount(line.premiumMinor, style),
          formatAmount(line.amountMinor, style),
        ]),
      ];
      return fixture(code, `brazda-commission-${month}.csv`, "csv", utf8(csvText(rows, ","), false), lines);
    }
    case "JIS": {
      const bySheet = new Map<string, SeedLine[]>([
        ["Auto", []],
        ["Majetek", []],
        ["Život", []],
      ]);
      for (const line of lines) {
        const sheet = ["POV", "HAV"].includes(line.product) ? "Auto" : ["ZIV", "URAZ"].includes(line.product) ? "Život" : "Majetek";
        bySheet.get(sheet)?.push(line);
      }
      const ordered = [...bySheet.values()].flat();
      const sheets = [...bySheet.entries()].map(([name, sheetLines]): SheetSpec => {
        const rows: Cell[][] = [
          ["Číslo smlouvy", "Pojistník", "Produkt", "Datum", "Pojistné", "Provize"],
          ...sheetLines.map((line): Cell[] => [
            line.policyNumber,
            line.clientName,
            line.product,
            DATES.excel(line.lineDate),
            minorToNumber(line.premiumMinor),
            minorToNumber(line.amountMinor),
          ]),
        ];
        rows.push(["Součet", null, null, null, null, { formula: `SUM(F2:F${rows.length})`, value: minorToNumber(sum(sheetLines)) }]);
        return { name, rows, dateColumns: [3] };
      });
      return fixture(code, `Jiskra ${month}.xlsx`, "xlsx", xlsxBytes(sheets), ordered);
    }
    case "MLY": {
      const style: AmountStyle = { thousands: " ", decimal: ",", negative: "trailing", suffix: "Kč" };
      // Product blocks separated by empty lines (docs/04 §4).
      const ordered = lines.toSorted((a, b) => a.product.localeCompare(b.product));
      const rows: string[][] = [["Číslo smlouvy", "Pojistník", "Produkt", "Datum", "Pojistné", "Provize"]];
      ordered.forEach((line, index) => {
        if (index > 0 && ordered[index - 1]?.product !== line.product) {
          rows.push([""]);
        }
        rows.push([
          line.policyNumber,
          line.clientName,
          line.product,
          DATES.dmyShort(line.lineDate),
          formatAmount(line.premiumMinor, style),
          formatAmount(line.amountMinor, style),
        ]);
      });
      return fixture(code, `Mlynska_${month.split("-")[1] ?? ""}-${month.split("-")[0] ?? ""}.csv`, "csv", encodeWindows1250(csvText(rows, ";")), ordered);
    }
    case "SKA": {
      const end = lastDayOf(month);
      const rows: Cell[][] = [
        ["Skalní pojišťovna, a.s."],
        ["Pobočka Olomouc, Horní náměstí 1"],
        ["Provizní výpis"],
        ["Zprostředkovatel: Javor & Partneři s.r.o."],
        [`Období: ${DATES.monthSlashYear(`${month}-01`)}`],
        [],
        ["Číslo smlouvy", "Pojistník", "SPZ", "Období", null, "Pojistné", "Provize"],
        [null, null, null, "od", "do", null, null],
        ...lines.map((line): Cell[] => [
          line.policyNumber,
          line.clientName,
          line.vehicleRef ?? "",
          DATES.dmyPadded(line.lineDate),
          DATES.dmyPadded(end),
          minorToNumber(line.premiumMinor),
          minorToNumber(line.amountMinor),
        ]),
      ];
      const merges = [
        { s: { r: 6, c: 3 }, e: { r: 6, c: 4 } },
        ...[0, 1, 2, 5, 6].map((c) => ({ s: { r: 6, c }, e: { r: 7, c } })),
      ];
      return fixture(code, `Skalni_provize_${month.split("-")[1] ?? ""}-${month.split("-")[0] ?? ""}.xlsx`, "xlsx", xlsxBytes([{ name: "Provize", rows, merges }]), lines);
    }
    case "LED": {
      const style: AmountStyle = { thousands: ".", decimal: ",", negative: "leading" };
      const rows = [
        ["Číslo smlouvy", "Klient", "Produkt", "Datum", "Pojistné", "Provize"],
        ...lines.map((line) => [
          line.policyNumber,
          line.clientName,
          line.product,
          DATES.iso(line.lineDate),
          formatAmount(line.premiumMinor, style),
          formatAmount(line.amountMinor, style),
        ]),
      ];
      return fixture(code, `lednacek_${compact(month)}.txt`, "csv", utf8(csvText(rows, "\t"), false), lines);
    }
    case "SED": {
      const rows: Cell[][] = [
        ["Číslo smlouvy", "Pojistník", "Typ provize", "Datum", "Pojistné", "Provize", "Měsíců trvání"],
        ...lines.map((line): Cell[] => [
          line.policyNumber,
          line.clientName,
          KIND_NAMES_SED[line.kind],
          DATES.excel(line.lineDate),
          minorToNumber(line.premiumMinor),
          minorToNumber(line.amountMinor),
          line.monthsInForce ?? 0,
        ]),
      ];
      return fixture(code, `SedmikraskaLife_${month.replace("-", "_")}.xlsx`, "xlsx", xlsxBytes([{ name: "Provize", rows, dateColumns: [3] }]), lines);
    }
    case "PRI": {
      const style: AmountStyle = { thousands: "", decimal: ",", negative: "leading", trimZero: true };
      const rows = [
        ["Číslo smlouvy", "Pojistník", "Produkt", "Období", "Pojistné", "Provize"],
        ...lines.map((line) => [
          line.policyNumber,
          line.clientName,
          line.product,
          DATES.monthSlashYear(line.lineDate),
          formatAmount(line.premiumMinor, style),
          formatAmount(line.amountMinor, style),
        ]),
      ];
      return fixture(code, `Pristav-${monthLabel(month).split(" ")[0] ?? month}.csv`, "csv", utf8(csvText(rows, ";"), false), lines);
    }
  }
}

export interface StatementOptions {
  seed: number;
  month: string;
  /** Lines per file as a multiple of the demo month's (the 50k-row benchmark uses ≈ 8.75). */
  scale?: number;
  lipovaPrefix?: boolean;
}

/** One statement of `code` for `month`. */
export function statementFor(code: InsurerCode, options: StatementOptions): StatementFixture {
  const count = Math.max(1, Math.round(insurer(code).lines * (options.scale ?? 1)));
  const lines = statementLines(code, {
    seed: options.seed,
    month: options.month,
    count,
    ...(options.lipovaPrefix === undefined ? {} : { lipovaPrefix: options.lipovaPrefix }),
  });
  return renderStatement(code, options.month, lines);
}
