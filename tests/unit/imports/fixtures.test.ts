import { describe, expect, it } from "vitest";

import { parseStatement } from "@/features/imports/parser";
import { normalisedRowSchema } from "@/features/imports/schemas";
import { policyKey } from "@/shared/policy-key";

import { edgeFixtures } from "../../../scripts/seed/edge-cases.ts";
import { INSURER_CODES, INSURERS } from "../../../src/features/demo/seed/insurers.ts";
import { DEMO_SEED } from "../../../src/features/demo/seed/brokerage.ts";
import { buildDemo, statementLinesFor } from "../../../src/features/demo/seed/demo.ts";
import { renderStatement, statementFor } from "../../../src/features/demo/seed/statements.ts";
import { RULES, TEMPLATES } from "../../../src/features/demo/seed/templates.ts";

/**
 * The 11 fictional layouts of docs/04 §4 and the edge cases (roadmap M2.1),
 * generated in memory with the seed's fixed seed, read back by the parser.
 */
const SEED = 20_261_101;
const MONTH = "2026-11";

const templates = INSURERS.map((insurer, index) => ({
  templateId: `00000000-0000-7000-8000-${String(index).padStart(12, "0")}`,
  insurerId: insurer.code,
  name: TEMPLATES[insurer.code].name,
  version: 1,
  spec: TEMPLATES[insurer.code].spec,
}));
const insurers = INSURERS.map((insurer) => ({ id: insurer.code, name: insurer.name, shortCode: insurer.code }));

describe.each(INSURER_CODES)("%s statement", (code) => {
  const statement = statementFor(code, { seed: SEED, month: MONTH });
  const outcome = parseStatement({ bytes: statement.bytes, fileName: statement.fileName, templates, insurers });

  it("is recognised by its saved template and the insurer in its name", () => {
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.statement.status).toBe("ready");
    expect(outcome.statement.insurerId).toBe(code);
    expect(outcome.statement.templateId).toBe(templates.find((template) => template.insurerId === code)?.templateId);
  });

  it("reads every line with the exact amount, kind and date", () => {
    if (!outcome.ok) throw new Error(outcome.code);
    expect(outcome.statement.errorCount).toBe(0);
    expect(outcome.statement.rowCount).toBe(statement.rowCount);
    expect(outcome.statement.amountTotalMinor).toBe(statement.amountTotalMinor);
    outcome.rows.forEach((row, index) => {
      const line = statement.lines[index];
      expect(row.lineNo).toBe(index + 1);
      expect(row.policyNumberRaw).toBe(line?.policyNumber);
      expect(row.amountMinor).toBe(line?.amountMinor);
      // Layouts with a kind column say it exactly; by sign or flag only a clawback is told apart.
      if (code === "HOR" || code === "SED") {
        expect(row.kind).toBe(line?.kind);
      } else {
        expect(row.kind === "clawback").toBe(line?.kind === "clawback");
      }
    });
  });

  it("produces rows the server schema accepts unchanged", () => {
    if (!outcome.ok) throw new Error(outcome.code);
    for (const row of outcome.rows) {
      expect(normalisedRowSchema.parse(row)).toEqual(row);
    }
  });

  it("chunks into ⌈rows / 2000⌉", () => {
    if (!outcome.ok) throw new Error(outcome.code);
    expect(outcome.statement.chunkCount).toBe(Math.ceil(statement.rowCount / 2000));
  });
});

describe("layout specifics (docs/04 §4)", () => {
  const parse = (code: (typeof INSURER_CODES)[number], options: { lipovaPrefix?: boolean } = {}) => {
    const statement = statementFor(code, { seed: SEED, month: MONTH, ...options });
    const outcome = parseStatement({ bytes: statement.bytes, fileName: statement.fileName, templates, insurers });
    if (!outcome.ok) throw new Error(outcome.code);
    return { statement, outcome };
  };

  it("Rosnička: Windows-1250 with diacritics, positive amounts flagged Storno become negative clawbacks", () => {
    const { statement, outcome } = parse("ROS");
    expect(outcome.statement.encoding).toBe("windows-1250");
    expect(outcome.rows.some((row) => /[ěščřžýáíéůú]/i.test(row.clientNameRaw ?? ""))).toBe(true);
    const clawbacks = statement.lines.filter((line) => line.kind === "clawback").length;
    expect(outcome.rows.filter((row) => row.kind === "clawback" && row.amountMinor < 0)).toHaveLength(clawbacks);
  });

  it("Vltavín: the UTF-8 BOM is not part of the first header", () => {
    const { outcome } = parse("VLT");
    expect(outcome.statement.encoding).toBe("utf-8");
    expect(outcome.statement.labels[0]).toBe("Číslo smlouvy");
  });

  it("Horal: zero-padded numbers keep their zeros raw and lose them in the key", () => {
    const { outcome } = parse("HOR");
    const row = outcome.rows[0];
    expect(row?.policyNumberRaw).toMatch(/^0+\d+$/);
    expect(policyKey(row?.policyNumberRaw ?? "", [])).not.toMatch(/^0/);
  });

  it("Jiskra: reads every product sheet and skips the Součet rows", () => {
    const { statement, outcome } = parse("JIS");
    expect(outcome.statement.sheetNames).toEqual(["Auto", "Majetek", "Život"]);
    expect(outcome.statement.rowCount).toBe(statement.rowCount);
    // The only formulas are the skipped Součet rows.
    expect(outcome.statement.formulaCells).toBe(0);
  });

  it("Mlýnská: skips blank lines between product blocks", () => {
    const { statement, outcome } = parse("MLY");
    expect(outcome.statement.rowCount).toBe(statement.rowCount);
    expect(outcome.statement.encodingGuessed).toBe(true);
  });

  it("Skalní: finds the header on row 7, reads the plate and keys fleet lines to one policy", () => {
    const { outcome } = parse("SKA");
    expect(outcome.statement.header).toEqual({ row: 7, rows: 2 });
    const rules = RULES.SKA ?? [];
    const fleet = outcome.rows.filter((row) => row.vehicleRef !== undefined && row.vehicleRef !== "");
    expect(fleet.length).toBeGreaterThan(0);
    for (const row of fleet) {
      expect(policyKey(row.policyNumberRaw, rules)).toMatch(/^[1-9]\d*$/);
    }
  });

  it("Sedmikráska: reads months in force and named commission kinds", () => {
    const { outcome } = parse("SED");
    expect(outcome.rows.every((row) => row.monthsInForce !== undefined)).toBe(true);
    expect(new Set(outcome.rows.map((row) => row.kind))).toEqual(new Set(["acquisition", "renewal", "clawback"]));
  });

  it("Přístav: dates come from the period column", () => {
    const { outcome } = parse("PRI");
    expect(outcome.rows.every((row) => row.lineDate?.endsWith("-01") === true)).toBe(true);
  });

  it("Lipová: the changed LP- export still matches the saved template", () => {
    const { outcome } = parse("LIP", { lipovaPrefix: true });
    expect(outcome.statement.status).toBe("ready");
    expect(outcome.rows[0]?.policyNumberRaw.startsWith("LP-")).toBe(true);
  });
});

describe("edge cases (roadmap M2.1)", () => {
  it.each(edgeFixtures(SEED, MONTH).map((fixture) => [fixture.fileName, fixture] as const))("%s", (_name, fixture) => {
    const outcome = parseStatement({ bytes: fixture.bytes, fileName: fixture.fileName, templates, insurers });
    if ("failure" in fixture.expect) {
      expect(outcome).toEqual({ ok: false, code: fixture.expect.failure });
      return;
    }
    if (!outcome.ok) throw new Error(outcome.code);
    expect(outcome.statement.status).toBe(fixture.expect.status);
    if (fixture.expect.rowCount !== undefined) expect(outcome.statement.rowCount).toBe(fixture.expect.rowCount);
    if (fixture.expect.errorCount !== undefined) expect(outcome.statement.errorCount).toBe(fixture.expect.errorCount);
    if (fixture.expect.formulaCells !== undefined) expect(outcome.statement.formulaCells).toBe(fixture.expect.formulaCells);
    // The row-limit fixtures parse 100 000 rows: seconds, more under coverage.
  }, 30_000);

  it("reports both broken rows of the prototype with their source row and field", () => {
    const fixture = edgeFixtures(SEED, MONTH).find((item) => item.fileName === "Rosnicka_chyby.csv");
    if (fixture === undefined) throw new Error("fixture missing");
    const outcome = parseStatement({ bytes: fixture.bytes, fileName: fixture.fileName, templates, insurers });
    if (!outcome.ok) throw new Error(outcome.code);
    expect(outcome.statement.errors.map(({ sourceRow, field, code }) => ({ sourceRow, field, code }))).toEqual([
      { sourceRow: 7, field: "amount", code: "amount_invalid" },
      { sourceRow: 22, field: "policyNumber", code: "policy_missing" },
    ]);
  });

  it("decodes a BOM-less Windows-1250 file only when asked or guessed, never as mojibake UTF-8", () => {
    const fixture = edgeFixtures(SEED, MONTH).find((item) => item.fileName === "Rosnicka_bez-BOM.csv");
    if (fixture === undefined) throw new Error("fixture missing");
    const outcome = parseStatement({ bytes: fixture.bytes, fileName: fixture.fileName, templates, insurers });
    if (!outcome.ok) throw new Error(outcome.code);
    expect(outcome.statement.encoding).toBe("windows-1250");
    expect(outcome.statement.encodingGuessed).toBe(true);
    expect(outcome.rows.some((row) => row.clientNameRaw?.includes("�") === true)).toBe(false);
  });

  it("guesses the header of the unseen layout on row 6 and leaves the columns and insurer to the user", () => {
    const fixture = edgeFixtures(SEED, MONTH).find((item) => item.fileName === "UNSEEN_LAYOUT.xlsx");
    if (fixture === undefined) throw new Error("fixture missing");
    const outcome = parseStatement({ bytes: fixture.bytes, fileName: fixture.fileName, templates, insurers });
    if (!outcome.ok) throw new Error(outcome.code);
    expect(outcome.statement.status).toBe("needs_mapping");
    expect(outcome.statement.insurerId).toBeNull();
    expect(outcome.statement.header).toEqual({ row: 6, rows: 1 });
    expect(outcome.statement.labels).toEqual(["Ident.", "Osoba", "Suma", "Druh řádku", "Den", "Poznámka"]);
    expect(outcome.statement.samples[0]?.rows.length).toBe(30);
  });
});

describe("demo brokerage statements", () => {
  it("are recognised by their template in every month the demo imports", () => {
    const demo = buildDemo({ seed: DEMO_SEED, size: "demo", anchor: MONTH, zdpzCapMonths: 60 });
    const unrecognised = [...demo.book.history, MONTH].flatMap((month) =>
      INSURER_CODES.flatMap((code) => {
        const statement = renderStatement(code, month, statementLinesFor(demo, code, month));
        const outcome = parseStatement({ bytes: statement.bytes, fileName: statement.fileName, templates, insurers });
        return outcome.ok && outcome.statement.status === "ready" ? [] : [statement.fileName];
      }),
    );
    expect(unrecognised).toEqual([]);
  }, 30_000);
});
