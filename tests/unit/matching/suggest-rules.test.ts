import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { MIN_SUGGESTION_LINES, ruleGroupKey, suggestRules } from "@/features/matching/suggest-rules";
import { NORMALIZATION_OPS, policyKey } from "@/shared/policy-key";

function lines(numbers: readonly string[]) {
  return numbers.map((policyNumberRaw, index) => ({ lineId: `l${index}`, policyNumberRaw }));
}

const BOOK = Array.from({ length: 200 }, (_, index) => String(12_000 + index).padStart(7, "0"));
const bookKeys = new Set(BOOK.map((number) => policyKey(number, [])));

describe("suggestRules", () => {
  it("suggests stripping a new prefix when it turns enough numbers into keys of the book", () => {
    const changed = lines(BOOK.slice(0, 140).map((number) => `LP-${number}`));
    const [suggestion, ...rest] = suggestRules(changed, [], bookKeys);
    expect(rest).toEqual([]);
    expect(suggestion?.rules).toEqual([{ op: "strip_prefix", arg: "LP-" }]);
    expect(suggestion?.lines).toHaveLength(140);
    expect(suggestion?.lines[0]).toEqual({ lineId: "l0", policyKey: policyKey(BOOK[0] ?? "", []) });
  });

  it("needs at least ten lines before it suggests anything", () => {
    const few = lines(BOOK.slice(0, MIN_SUGGESTION_LINES - 1).map((number) => `LP-${number}`));
    expect(suggestRules(few, [], bookKeys)).toEqual([]);
  });

  it("finds suffixes and separators, and keeps suggestions for disjoint lines", () => {
    const suffixed = BOOK.slice(0, 12).map((number) => `${number}/A`);
    const prefixed = BOOK.slice(12, 30).map((number) => `XX ${number}`);
    const suggestions = suggestRules(lines([...suffixed, ...prefixed]), [], bookKeys);
    expect(suggestions.map((suggestion) => suggestion.lines.length)).toEqual([18, 12]);
    expect(suggestions[0]?.rules).toEqual([{ op: "strip_prefix", arg: "XX " }]);
    expect(suggestions[1]?.rules).toEqual([{ op: "strip_suffix", arg: "/A" }]);
    const ids = suggestions.flatMap((suggestion) => suggestion.lines.map((line) => line.lineId));
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("applies suggestions after the insurer's current rules and ignores lines those rules already match", () => {
    const current = [{ op: "remove_chars" as const, arg: "." }];
    const numbers = BOOK.slice(0, 15).map((number) => `LP-${number.slice(0, 3)}.${number.slice(3)}`);
    const [suggestion] = suggestRules(lines([...numbers, BOOK[100] ?? ""]), current, bookKeys);
    expect(suggestion?.rules).toEqual([{ op: "strip_prefix", arg: "LP-" }]);
    expect(suggestion?.lines).toHaveLength(15);
  });

  it("never suggests anything outside the closed DSL, and every suggested line maps to a key of the book", () => {
    fc.assert(
      fc.property(fc.array(fc.string({ maxLength: 20 }), { maxLength: 60 }), fc.array(fc.constantFrom(...BOOK), { maxLength: 40 }), (noise, valid) => {
        const prefixed = valid.map((number) => `AB/${number}`);
        for (const suggestion of suggestRules(lines([...noise, ...prefixed]), [], bookKeys)) {
          for (const rule of suggestion.rules) {
            expect(NORMALIZATION_OPS).toContain(rule.op);
            expect((rule.arg ?? "").length).toBeLessThanOrEqual(16);
          }
          for (const line of suggestion.lines) {
            expect(bookKeys.has(line.policyKey)).toBe(true);
          }
        }
      }),
    );
  });
});

describe("ruleGroupKey", () => {
  it("groups by insurer and rule set", () => {
    expect(ruleGroupKey("ins", [{ op: "strip_prefix", arg: "LP-" }])).toBe("unknown_policy:rule:ins:strip_prefix:LP-");
    expect(ruleGroupKey("ins", [{ op: "strip_prefix", arg: "A" }, { op: "ltrim_zeros", arg: null }])).toBe("unknown_policy:rule:ins:strip_prefix:A+ltrim_zeros:");
  });
});
