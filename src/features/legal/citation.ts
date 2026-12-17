import { z } from "@/shared/zod";

import { addDays, isWorkingDay, noticeDeadline, sendByDate } from "./dates";

/**
 * The legal-rule citation behind every computed notice date (US-51, 03 §31):
 * which rule version, the computation step by step, the source and when it
 * was verified. Pure and isomorphic — the server loads the rule rows, the
 * book form computes a live preview in the browser with the same code.
 */

export const NOTICE_RULE_CODES = ["CZ-OZ-2807", "CZ-OZ-2803-2"] as const;
export type NoticeRuleCode = (typeof NOTICE_RULE_CODES)[number];

export interface NoticeRuleDto {
  code: NoticeRuleCode;
  titleCs: string;
  titleEn: string;
  summaryEn: string;
  noticeWeeks: number;
  effectiveFrom: string;
  effectiveTo: string | null;
  sourceUrl: string;
  verifiedOn: string;
}

export const noticeRuleParamsSchema = z.object({ notice_weeks: z.int().min(1).max(52) });

export interface NoticeCitation {
  rule: NoticeRuleDto;
  periodEnd: string;
  noticeDeadline: string;
  sendByDate: string;
  /** Working days between send-by and the deadline (the organisation's margin). */
  marginDays: number;
  /** Public holidays the send-by count skipped (`24. 12. je svátek`, 04 §10 edge). */
  holidaysSkipped: string[];
}

/** The rule for a policy's term: § 2807 for regular insurance, § 2803(2) for fixed terms that renew; none for fixed terms. */
export function noticeRuleCodeFor(termKind: "indefinite" | "fixed_auto_renew" | "fixed"): NoticeRuleCode | null {
  switch (termKind) {
    case "indefinite":
      return "CZ-OZ-2807";
    case "fixed_auto_renew":
      return "CZ-OZ-2803-2";
    case "fixed":
      return null;
  }
}

/** The version of `code` in force on `day` among the loaded rules, or null. */
export function ruleInForce(rules: readonly NoticeRuleDto[], code: NoticeRuleCode, day: string): NoticeRuleDto | null {
  return (
    rules
      .filter((rule) => rule.code === code && rule.effectiveFrom <= day && (rule.effectiveTo === null || rule.effectiveTo > day))
      .toSorted((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom))[0] ?? null
  );
}

/** Deadline, send-by and the steps between them, or null when no rule is in force for the period end. */
export function noticeCitation(rules: readonly NoticeRuleDto[], code: NoticeRuleCode, periodEnd: string, marginDays: number): NoticeCitation | null {
  const rule = ruleInForce(rules, code, periodEnd);
  if (rule === null) {
    return null;
  }
  const deadline = noticeDeadline(periodEnd, rule.noticeWeeks);
  const sendBy = sendByDate(deadline, marginDays);
  const skipped: string[] = [];
  for (let day = sendBy; day < deadline; day = addDays(day, 1)) {
    const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
    // A weekday that is not a working day is a public holiday.
    if (weekday !== 0 && weekday !== 6 && !isWorkingDay(day)) {
      skipped.push(day);
    }
  }
  return { rule, periodEnd, noticeDeadline: deadline, sendByDate: sendBy, marginDays, holidaysSkipped: skipped };
}
