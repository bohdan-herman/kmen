import { describe, expect, it } from "vitest";

import { explainLine, explainMissing, rulesOf } from "@/features/matching/explain";
import type { MatchReason } from "@/features/matching/schemas";

const base = { raw: "LP-0012345", key: "12345", rulesVersion: 4 };

describe("explainLine", () => {
  it("explains a key match with rules and the expected commission, with the difference as the figure", () => {
    const reason: MatchReason = {
      step: "key",
      ...base,
      rules: [{ op: "strip_prefix", arg: "LP-" }],
      expected: { agreementId: null, basis: "first_year", rateBp: 1_200, baseMinor: 343_333, policyYear: 1, expectedMinor: 41_200 },
    };
    expect(explainLine(reason, 31_200)).toEqual({
      sentences: [
        { key: "explain.keyWithRules", values: { raw: "LP-0012345", key: "12345", count: 1, version: 4 } },
        { key: "explain.expected.first_year", values: { expectedMinor: 41_200, rate: 0.12, baseMinor: 343_333, year: 1 } },
      ],
      deltaMinor: -10_000,
    });
    expect(rulesOf(reason)).toEqual([{ op: "strip_prefix", arg: "LP-" }]);
  });

  it("explains clawbacks by their verdict", () => {
    const reason: MatchReason = {
      step: "key",
      ...base,
      rules: [],
      clawback: { verdict: "policy_active", method: null, windowMonths: null, monthsInForce: null, capMonths: null, legalRuleCode: null, endDate: null, endReason: null, expectedMinor: null },
    };
    expect(explainLine(reason, -5_000).sentences.map((sentence) => sentence.key)).toEqual(["explain.key", "explain.clawback.policy_active"]);
    expect(explainLine(reason, -5_000).deltaMinor).toBeNull();
  });

  it("explains duplicates, suggestions and unknown numbers without a figure", () => {
    expect(explainLine({ step: "duplicate", ...base, duplicateOfLineId: crypto.randomUUID(), duplicateOfImportId: crypto.randomUUID(), duplicateOfPeriod: "2026-10" }, 100).sentences).toEqual([
      { key: "explain.duplicate", values: { period: "2026-10" } },
    ]);
    const suggestion: MatchReason = { step: "rule_suggestion", ...base, suggestedRules: [{ op: "strip_prefix", arg: "LP-" }], candidatePolicyId: crypto.randomUUID() };
    expect(explainLine(suggestion, 100).sentences.map((sentence) => sentence.key)).toEqual(["explain.unknownNumber", "explain.ruleSuggestion"]);
    expect(rulesOf(suggestion)).toHaveLength(1);
    expect(explainLine({ step: "unknown", ...base }, 100).sentences.map((sentence) => sentence.key)).toEqual(["explain.unknownNumber", "explain.notInBook"]);
    expect(explainLine(null, 100)).toEqual({ sentences: [{ key: "explain.pending", values: {} }], deltaMinor: null });
  });
});

describe("explainMissing", () => {
  it("explains a missing payment from the exception's detail", () => {
    expect(explainMissing({ basis: "renewal", rateBp: 1_500, baseMinor: 212_267, policyYear: 3, frequency: "monthly", expectedMinor: 31_840 })).toEqual({
      sentences: [{ key: "explain.missing.renewal", values: { expectedMinor: 31_840, rate: 0.15, baseMinor: 212_267, year: 3 } }],
      deltaMinor: -31_840,
    });
  });
});
