import { describe, expect, it } from "vitest";

import { sourceValues } from "@/features/matching/components/source-values";

/** An exception's source row reads as parsed where that is certain (04 §6, M9 review M2). */

const plain = (text: string | null) => (text === null ? null : text.replace(/[  ]/g, " "));

describe("sourceValues", () => {
  const raw = { "Číslo smlouvy": "46338", Pojistník: "Svoboda Ivo", Datum: "46338", Provize: "28.22", Pojistné: "1651.42" };

  it("reads the line's amount and an Excel date near the statement month, keeping the raw text", () => {
    const values = sourceValues(raw, { amountMinor: 2_822, period: "2026-11", policyNumber: null }, "cs");
    const byLabel = Object.fromEntries(values.map((value) => [value.label, value]));
    expect(plain(byLabel.Provize?.parsed ?? null)).toBe("28,22 Kč");
    expect(byLabel.Provize?.raw).toBe("28.22");
    expect(plain(byLabel.Datum?.parsed ?? null)).toBe("12. 11. 2026");
    expect(byLabel.Pojistník?.parsed).toBeNull();
    // Not the line's amount and not recognisable for sure: as written.
    expect(byLabel.Pojistné?.parsed).toBeNull();
  });

  it("never reads the policy number as a date", () => {
    const values = sourceValues(raw, { amountMinor: null, period: "2026-11", policyNumber: "46338" }, "cs");
    expect(values.find((value) => value.label === "Číslo smlouvy")?.parsed).toBeNull();
    expect(values.find((value) => value.label === "Datum")?.parsed).toBeNull();
  });

  it("ignores five-digit numbers far from the statement month", () => {
    const values = sourceValues({ Kód: "12345" }, { amountMinor: null, period: "2026-11", policyNumber: null }, "en");
    expect(values[0]?.parsed).toBeNull();
  });

  it("reads the premium and the date the server parsed, and only that date (M9 review M2)", () => {
    const values = sourceValues(
      { Datum: "46338", Splatnost: "46345", Pojistné: "1651.42", Provize: "28.22" },
      { amountMinor: 2_822, period: "2026-11", policyNumber: null, lineDate: "2026-11-12", premiumBaseMinor: 165_142 },
      "cs",
    );
    const byLabel = Object.fromEntries(values.map((value) => [value.label, value]));
    expect(plain(byLabel.Pojistné?.parsed ?? null)).toBe("1 651,42 Kč");
    expect(plain(byLabel.Datum?.parsed ?? null)).toBe("12. 11. 2026");
    // Another serial near the month is not the line's date: as written.
    expect(byLabel.Splatnost?.parsed).toBeNull();
  });

  it("matches the amount whatever the decimal separator and sign", () => {
    const values = sourceValues({ Částka: "-1 756,55" }, { amountMinor: -175_655, period: "2026-11", policyNumber: null }, "cs");
    expect(plain(values[0]?.parsed ?? null)).toBe("−1 756,55 Kč");
  });
});
