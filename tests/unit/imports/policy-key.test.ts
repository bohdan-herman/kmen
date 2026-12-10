import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { canonicalKey, type NormalizationRule, policyKey } from "@/shared/policy-key";

describe("canonicalKey (ADR 0009)", () => {
  it.each([
    ["0012345", "12345"],
    ["LP-0012345", "LP0012345"],
    ["VL/2023/004512", "VL2023004512"],
    ["0000123456", "123456"],
    ["P 2023 004512", "P2023004512"],
    ["4512345-k", "4512345K"],
    ["žluťoučký 12", "LUOUK12"],
    ["000", ""],
  ])("%s → %s", (raw, key) => {
    expect(canonicalKey(raw)).toBe(key);
  });

  it("is idempotent and yields only A–Z0–9 without leading zeros", () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 60 }), (raw) => {
        const key = canonicalKey(raw);
        expect(canonicalKey(key)).toBe(key);
        expect(key).toMatch(/^([A-Z1-9][A-Z0-9]*)?$/);
      }),
    );
  });
});

describe("policyKey with insurer rules", () => {
  it("applies Skalní's vehicle-suffix rules before the canonical key (docs/04 §4)", () => {
    const rules: NormalizationRule[] = [
      { op: "strip_prefix", arg: "SK " },
      { op: "take_before", arg: " " },
    ];
    expect(policyKey("SK 1234567 01", rules)).toBe("1234567");
    expect(policyKey("  SK 0001234 99 ", rules)).toBe("1234");
  });

  it.each<[NormalizationRule, string, string]>([
    [{ op: "strip_prefix", arg: "LP-" }, "LP-0012345", "12345"],
    [{ op: "strip_prefix", arg: "LP-" }, "0012345", "12345"],
    [{ op: "strip_suffix", arg: "-K" }, "4512345-K", "4512345"],
    [{ op: "remove_chars", arg: "/-" }, "VL/2023-0045", "VL20230045"],
    [{ op: "take_before", arg: "/" }, "123/45", "123"],
    [{ op: "take_after", arg: "/" }, "VL/45", "45"],
    [{ op: "take_after", arg: "#" }, "VL/45", "VL45"],
    [{ op: "ltrim_zeros", arg: null }, "00A1", "A1"],
    [{ op: "uppercase", arg: null }, "ab1", "AB1"],
  ])("%o turns %s into %s", (rule, raw, key) => {
    expect(policyKey(raw, [rule])).toBe(key);
  });

  it("treats arguments as literals, never as patterns (T-IN-04)", () => {
    expect(policyKey("A.B*C", [{ op: "remove_chars", arg: ".*" }])).toBe("ABC");
    expect(policyKey("(a+)+b", [{ op: "strip_prefix", arg: "(a+)+" }])).toBe("B");
  });

  it("without rules equals the canonical key", () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 60 }), (raw) => {
        expect(policyKey(raw, [])).toBe(canonicalKey(raw.trim()));
      }),
    );
  });
});
