import type { NormalizationOp, NormalizationRule } from "@/shared/policy-key";

import type { ClawbackReason, ExpectedReason, MatchReason, MissingDetail } from "./schemas";

/**
 * Turns a line's stored explanation (match_reason, written by the matching
 * statements) into sentences for the explanation block (03-components §30).
 * Pure: it returns message keys with their values; the component translates
 * them and formats money with Intl. Money values end in `Minor`.
 */
/** Message keys of the `Lines` namespace a sentence can use. */
export type SentenceKey =
  | "explain.pending"
  | "explain.lineHidden"
  | "explain.key"
  | "explain.keyWithRules"
  | `explain.expected.${ExpectedReason["basis"]}`
  | `explain.clawback.${ClawbackReason["verdict"]}`
  | "explain.duplicate"
  | "explain.unknownNumber"
  | "explain.ruleSuggestion"
  | "explain.nameSuggestion"
  | "explain.notInBook"
  | `explain.missing.${MissingDetail["basis"]}`
  | `rules.${NormalizationOp}`;

export interface Sentence {
  key: SentenceKey;
  values: Record<string, string | number>;
}

export interface Explanation {
  sentences: Sentence[];
  /** The figure shown right-aligned: actual − expected, when there is an expectation. */
  deltaMinor: number | null;
}

export function ruleSentence(rule: NormalizationRule): Sentence {
  return { key: `rules.${rule.op}`, values: { arg: rule.arg ?? "" } };
}

function expectedSentence(expected: ExpectedReason): Sentence {
  return {
    key: `explain.expected.${expected.basis}`,
    values: { expectedMinor: expected.expectedMinor, rate: expected.rateBp / 10_000, baseMinor: expected.baseMinor, year: expected.policyYear },
  };
}

function clawbackSentence(clawback: ClawbackReason): Sentence {
  return {
    key: `explain.clawback.${clawback.verdict}`,
    values: {
      method: clawback.method ?? "none",
      window: clawback.windowMonths ?? 0,
      cap: clawback.capMonths ?? 0,
      months: clawback.monthsInForce ?? 0,
      expectedMinor: -(clawback.expectedMinor ?? 0),
    },
  };
}

/** An advisor's exception whose statement line they may not read and whose own record holds no reason (M9 review M9). */
export const LINE_HIDDEN: Explanation = { sentences: [{ key: "explain.lineHidden", values: {} }], deltaMinor: null };

export function explainLine(reason: MatchReason | null, amountMinor: number): Explanation {
  if (reason === null) {
    return { sentences: [{ key: "explain.pending", values: {} }], deltaMinor: null };
  }
  switch (reason.step) {
    case "key": {
      const sentences: Sentence[] = [
        reason.rules.length === 0
          ? { key: "explain.key", values: { raw: reason.raw, key: reason.key } }
          : { key: "explain.keyWithRules", values: { raw: reason.raw, key: reason.key, count: reason.rules.length, version: reason.rulesVersion } },
      ];
      if (reason.expected !== undefined) {
        sentences.push(expectedSentence(reason.expected));
        return { sentences, deltaMinor: amountMinor - reason.expected.expectedMinor };
      }
      if (reason.clawback !== undefined) {
        sentences.push(clawbackSentence(reason.clawback));
        return { sentences, deltaMinor: reason.clawback.expectedMinor === null ? null : amountMinor - reason.clawback.expectedMinor };
      }
      return { sentences, deltaMinor: null };
    }
    case "duplicate":
      return { sentences: [{ key: "explain.duplicate", values: { period: reason.duplicateOfPeriod } }], deltaMinor: null };
    case "rule_suggestion":
      return {
        sentences: [
          { key: "explain.unknownNumber", values: { raw: reason.raw, key: reason.key } },
          { key: "explain.ruleSuggestion", values: { count: reason.suggestedRules.length } },
        ],
        deltaMinor: null,
      };
    case "suggestion":
      return {
        sentences: [
          { key: "explain.unknownNumber", values: { raw: reason.raw, key: reason.key } },
          { key: "explain.nameSuggestion", values: { score: reason.nameScore } },
        ],
        deltaMinor: null,
      };
    case "unknown":
      return { sentences: [{ key: "explain.unknownNumber", values: { raw: reason.raw, key: reason.key } }, { key: "explain.notInBook", values: {} }], deltaMinor: null };
  }
}

/** The rules a key match or a suggestion names, for the list under the sentence. */
export function rulesOf(reason: MatchReason | null): NormalizationRule[] {
  if (reason?.step === "key") {
    return reason.rules;
  }
  if (reason?.step === "rule_suggestion") {
    return reason.suggestedRules;
  }
  return [];
}

/** A missing payment has no line: its sentence comes from the exception's detail (step 7). */
export function explainMissing(detail: MissingDetail): Explanation {
  return {
    sentences: [
      {
        key: `explain.missing.${detail.basis}`,
        values: { expectedMinor: detail.expectedMinor, rate: detail.rateBp / 10_000, baseMinor: detail.baseMinor, year: detail.policyYear },
      },
    ],
    deltaMinor: -detail.expectedMinor,
  };
}
