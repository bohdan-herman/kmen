import { describe, expect, it } from "vitest";

import { primaryDecision } from "@/features/matching/components/inbox/decision-map";

const CANDIDATE = { policyId: "00000000-0000-4000-8000-000000000099", number: "1046160", isCandidate: true };

describe("primaryDecision", () => {
  it("matches an unknown policy to its candidate and offers a new policy without one", () => {
    expect(primaryDecision({ kind: "unknown_policy", policy: CANDIDATE })).toEqual({ type: "match", policyId: CANDIDATE.policyId, number: "1046160" });
    expect(primaryDecision({ kind: "unknown_policy", policy: null })).toEqual({ type: "createPolicy" });
  });

  it("confirms a suggestion", () => {
    expect(primaryDecision({ kind: "suggested_match", policy: CANDIDATE })).toEqual({ type: "confirm" });
  });

  it("never offers a claim for a line the insurer paid", () => {
    for (const kind of ["unknown_policy", "suggested_match", "duplicate_line"] as const) {
      const decision = primaryDecision({ kind, policy: null });
      expect(decision.type === "resolve" && decision.resolution === "claim_raised").toBe(false);
    }
  });

  it("closes duplicates as not an issue, claims money that is missing or wrong and disputes clawbacks", () => {
    expect(primaryDecision({ kind: "duplicate_line", policy: null })).toEqual({ type: "resolve", resolution: "not_an_issue", label: "notAnIssue" });
    expect(primaryDecision({ kind: "missing_payment", policy: null })).toEqual({ type: "resolve", resolution: "claim_raised", label: "claim" });
    expect(primaryDecision({ kind: "amount_mismatch", policy: null })).toEqual({ type: "resolve", resolution: "claim_raised", label: "claim" });
    expect(primaryDecision({ kind: "unexpected_clawback", policy: null })).toEqual({ type: "resolve", resolution: "claim_raised", label: "dispute" });
  });
});
