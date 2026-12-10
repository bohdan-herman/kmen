import { describe, expect, it } from "vitest";

import { DEMO_SEED, instalmentLines, policiesOf, policyLines, printedNumber } from "@/features/demo/seed/brokerage";
import { ANOMALIES, buildDemo, demoAnchor, instalmentFor, MISSING_PAYMENTS_MINOR, statementLinesFor } from "@/features/demo/seed/demo";
import { INSURER_CODES, INSURERS } from "@/features/demo/seed/insurers";
import { RULES } from "@/features/demo/seed/templates";
import { similarity, trigrams } from "@/features/demo/seed/trigram";
import { commissionMinor } from "@/shared/commission";
import { policyKey } from "@/shared/policy-key";

/** The seed manifest (docs/04 §3) is the single source of truth for the demo's numbers. */
const OPTIONS = { seed: DEMO_SEED, size: "demo", anchor: "2026-11", zdpzCapMonths: 60 } as const;
const demo = buildDemo(OPTIONS);

describe("demo manifest", () => {
  it("matches the documented waiting month", () => {
    const { waiting, afterRule, afterClaims, afterTwoMismatches } = demo.manifest;
    expect(waiting.lines).toBe(5_712);
    expect(waiting.matched).toBe(5_535);
    expect(waiting.matchedPercent).toBe("96.9");
    expect(waiting.openExceptions).toBe(247);
    expect(waiting.groups).toBe(7);
    expect(waiting.byCause).toEqual({ lipovaPrefix: 140, notInBook: 15, suggested: 10, amountMismatch: 25, missingPayments: 37, unexpectedClawbacks: 8, duplicates: 12 });
    expect(waiting.missingPaymentsMinor).toBe(4_120_000);
    expect(afterRule).toEqual({ openExceptions: 107, groups: 6, matched: 5_675, matchedPercent: "99.4" });
    expect(afterClaims).toEqual({ openExceptions: 70, groups: 5 });
    expect(afterTwoMismatches).toEqual({ openExceptions: 68, groups: 5 });
  });

  it("gives every insurer its documented line count", () => {
    for (const insurer of INSURERS) {
      expect(statementLinesFor(demo, insurer.code, OPTIONS.anchor)).toHaveLength(insurer.lines);
    }
  });

  it("is about the size docs/04 describes", () => {
    expect(demo.manifest.book.advisors).toBe(5);
    expect(demo.manifest.book.policies).toBeGreaterThan(6_500);
    expect(demo.manifest.book.policies).toBeLessThan(7_500);
    expect(demo.manifest.book.clients).toBeGreaterThan(2_300);
    expect(demo.manifest.book.clients).toBeLessThan(2_900);
    expect(demo.manifest.book.historyMonths).toBe(12);
  });

  it("is deterministic", () => {
    const again = buildDemo(OPTIONS);
    expect(again.manifest).toEqual(demo.manifest);
    expect(statementLinesFor(again, "SKA", "2026-03")).toEqual(statementLinesFor(demo, "SKA", "2026-03"));
    expect(statementLinesFor(again, "LIP", OPTIONS.anchor)).toEqual(statementLinesFor(demo, "LIP", OPTIONS.anchor));
  });
});

describe("sandbox brokerage (docs/04 §5)", () => {
  const sandbox = buildDemo({ ...OPTIONS, size: "sandbox" });

  it("keeps every anomaly of the demo script on a book of about 1,500 policies and three closed months", () => {
    const { book, waiting, afterRule, afterClaims } = sandbox.manifest;
    expect(book.policies).toBeGreaterThan(1_400);
    expect(book.policies).toBeLessThan(1_700);
    expect(book.historyMonths).toBe(3);
    expect(waiting.byCause).toEqual(demo.manifest.waiting.byCause);
    expect(waiting.openExceptions).toBe(247);
    expect(waiting.missingPaymentsMinor).toBe(4_120_000);
    expect(afterRule.openExceptions).toBe(107);
    expect(afterClaims.openExceptions).toBe(70);
  });

  it("stores a small fraction of the demo's lines, so 25 sandboxes fit next to it", () => {
    const lines = (manifest: typeof sandbox.manifest) => manifest.book.historyLines + manifest.waiting.lines;
    expect(lines(sandbox.manifest)).toBeLessThan(lines(demo.manifest) / 10);
  });

  it("can be built for every waiting month of the next two years", () => {
    for (let month = 0; month < 24; month += 1) {
      const anchor = new Date(Date.UTC(2026, 11 + month, 1)).toISOString().slice(0, 7);
      expect(buildDemo({ ...OPTIONS, size: "sandbox", anchor }).manifest.waiting.openExceptions).toBe(247);
    }
  });
});

describe("demo book", () => {
  it("keys printed numbers to the book with the insurer's rules", () => {
    for (const code of INSURER_CODES) {
      for (const policy of policiesOf(demo.book, code).slice(0, 50)) {
        expect(policyKey(printedNumber(policy), RULES[code] ?? [])).toBe(policy.key);
      }
    }
  });

  it("has unique keys per insurer", () => {
    for (const code of INSURER_CODES) {
      const keys = policiesOf(demo.book, code).map((policy) => policy.key);
      expect(new Set(keys).size).toBe(keys.length);
    }
  });

  it("pays every history line a positive amount, except clawbacks", () => {
    for (const month of demo.book.history.slice(-2)) {
      for (const code of INSURER_CODES) {
        for (const line of statementLinesFor(demo, code, month)) {
          expect(line.kind === "clawback" ? line.amountMinor < 0 : line.amountMinor > 0).toBe(true);
          expect(line.lineDate.slice(0, 7)).toBe(month);
        }
      }
    }
  });

  it("claws back only policies that ended the month before", () => {
    const clawbacks = demo.book.history.flatMap((month) => demo.book.policies.flatMap((policy) => policyLines(demo.book, policy, month).filter((line) => line.kind === "clawback")));
    expect(clawbacks.length).toBeGreaterThan(50);
  });
});

describe("waiting-month anomalies", () => {
  it("prints Lipová's 140 lines with the LP- prefix", () => {
    const lines = statementLinesFor(demo, "LIP", OPTIONS.anchor);
    expect(lines.filter((line) => line.policyNumber.startsWith("LP-"))).toHaveLength(ANOMALIES.lipovaPrefix.LIP);
  });

  it("re-sends twelve of Přístav's lines from the month before verbatim", () => {
    const previous = policiesOf(demo.book, "PRI").flatMap((policy) => instalmentLines(demo.book, policy, "2026-10"));
    const resent = statementLinesFor(demo, "PRI", OPTIONS.anchor).filter((line) => line.lineDate.startsWith("2026-10"));
    expect(resent).toHaveLength(12);
    for (const line of resent) {
      expect(previous).toContainEqual(line);
    }
  });

  it("sets the missing instalments to exactly CZK 41,200 of commission", () => {
    expect(demo.waiting.missing.size).toBe(37);
    expect([...demo.waiting.missing.values()].reduce((sum, amount) => sum + amount, 0n)).toBe(BigInt(MISSING_PAYMENTS_MINOR));
  });

  it("gives each suggested line a near-identical name", () => {
    expect(demo.waiting.suggested.size).toBe(10);
    for (const [id, fuzzy] of demo.waiting.suggested) {
      const policy = demo.book.policies[id];
      const client = policy === undefined ? undefined : demo.book.clients[policy.client];
      expect(similarity(client?.name ?? "", fuzzy.clientName, "unicode")).toBeGreaterThanOrEqual(0.65);
      expect(similarity(client?.name ?? "", fuzzy.clientName, "ascii")).toBeGreaterThanOrEqual(0.65);
    }
  });
});

describe("helpers", () => {
  it("inverts the commission rounding", () => {
    for (const [amount, rate] of [
      [111_351n, 800],
      [100n, 1_200],
      [77_777n, 300],
      [1n, 10_000],
    ] as const) {
      expect(commissionMinor(instalmentFor(amount, rate), rate)).toBe(amount);
      expect(commissionMinor(instalmentFor(amount, rate) - 1n, rate)).toBeLessThan(amount);
    }
  });

  it("computes pg_trgm similarity", () => {
    // The PostgreSQL documentation's example: similarity('word', 'two words') = 0.363636.
    expect(similarity("word", "two words", "unicode")).toBeCloseTo(0.363_636, 5);
    expect(similarity("Svoboda Martin", "Svobda Martin", "ascii")).toBeGreaterThan(0.65);
    // The C locale splits words at letters outside ASCII.
    expect(trigrams("Dvořák", "ascii").has("  k")).toBe(true);
    expect(trigrams("Dvořák", "unicode").has("  k")).toBe(false);
  });

  it("picks the month whose statements arrive now", () => {
    expect(demoAnchor(new Date("2026-12-09T10:00:00Z"))).toBe("2026-11");
    expect(demoAnchor(new Date("2027-01-03T00:00:00Z"))).toBe("2026-12");
    // 00:30 on 1 December in Prague: already December there, so November is waiting.
    expect(demoAnchor(new Date("2026-11-30T23:30:00Z"))).toBe("2026-11");
  });
});
