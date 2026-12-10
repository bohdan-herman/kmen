import "server-only";

import { type NoticeCitation, noticeCitation, noticeRuleCodeFor, type NoticeRuleDto } from "@/features/legal/citation";

/**
 * Notice deadline and send-by of a policy (US-31: recomputed on every save),
 * from the rule for its term in force on the period end. Ended policies and
 * fixed terms that simply expire have none.
 */
export interface NoticeFields {
  termKind: "indefinite" | "fixed_auto_renew" | "fixed";
  status: "active" | "ended";
  currentPeriodEnd: string;
}

export function policyCitation(rules: readonly NoticeRuleDto[], policy: NoticeFields, marginDays: number): NoticeCitation | null {
  const code = noticeRuleCodeFor(policy.termKind);
  if (code === null || policy.status === "ended") {
    return null;
  }
  return noticeCitation(rules, code, policy.currentPeriodEnd, marginDays);
}
