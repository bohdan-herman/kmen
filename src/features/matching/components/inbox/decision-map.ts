import type { InboxExceptionKind, Resolution } from "../../schemas";

/**
 * The one primary decision per exception kind (04 §6, M9 review M7): the
 * decision the cause needs. A claim to the insurer is for money that did
 * not arrive or arrived wrong — never for a line the insurer paid under a
 * number the book does not know.
 *
 * | kind                        | primary                     |
 * |-----------------------------|-----------------------------|
 * | unknown policy + candidate  | Spárovat s {číslo}          |
 * | unknown policy, no candidate| Založit smlouvu             |
 * | suggested match             | Potvrdit návrh              |
 * | duplicate line              | Není problém                |
 * | amount mismatch, missing    | Do reklamace                |
 * | unexpected clawback         | Rozporovat (a claim)        |
 *
 * With a normalisation rule suggested for the group, *Vytvořit pravidlo* is
 * the secondary decision (the screen decides, it knows the group).
 */

export type PrimaryDecision =
  | { type: "confirm" }
  | { type: "match"; policyId: string; number: string }
  | { type: "createPolicy" }
  | { type: "resolve"; resolution: Resolution; label: "claim" | "dispute" | "notAnIssue" };

interface Decidable {
  kind: InboxExceptionKind;
  policy: { policyId: string; number: string; isCandidate: boolean } | null;
}

export function primaryDecision({ kind, policy }: Decidable): PrimaryDecision {
  switch (kind) {
    case "suggested_match":
      return policy === null ? { type: "createPolicy" } : { type: "confirm" };
    case "unknown_policy":
      return policy?.isCandidate === true ? { type: "match", policyId: policy.policyId, number: policy.number } : { type: "createPolicy" };
    case "duplicate_line":
      return { type: "resolve", resolution: "not_an_issue", label: "notAnIssue" };
    case "unexpected_clawback":
      return { type: "resolve", resolution: "claim_raised", label: "dispute" };
    case "amount_mismatch":
    case "missing_payment":
      return { type: "resolve", resolution: "claim_raised", label: "claim" };
  }
}
