import "server-only";

import { z } from "zod";

import type { Tx } from "@/server/db/tx";

import { noticeDeadline, sendByDate } from "../dates";

/**
 * Legal rules by code and effective date (ADR 0013). `legal_rules` is global
 * reference data, readable by every member; each rule's parameters are
 * validated here before anything computes with them.
 */

export interface LegalRuleDto {
  code: string;
  titleCs: string;
  titleEn: string;
  params: unknown;
  effectiveFrom: string;
  sourceUrl: string;
}

/** The version of rule `code` in force on `day`, or null. */
export async function legalRuleOn(tx: Tx, code: string, day: string): Promise<LegalRuleDto | null> {
  const on = new Date(`${day}T00:00:00Z`);
  const rule = await tx.legalRule.findFirst({
    where: { code, effectiveFrom: { lte: on }, OR: [{ effectiveTo: null }, { effectiveTo: { gt: on } }] },
    orderBy: { effectiveFrom: "desc" },
    select: { code: true, titleCs: true, titleEn: true, params: true, effectiveFrom: true, sourceUrl: true },
  });
  return rule === null ? null : { ...rule, effectiveFrom: rule.effectiveFrom.toISOString().slice(0, 10) };
}

const noticeParams = z.object({ notice_weeks: z.int().min(1).max(52) });

/** How many working days before the deadline the app recommends sending a notice (docs/04 §2). */
export const DEFAULT_SEND_BY_WORKING_DAYS = 5;

export interface NoticeDates {
  noticeDeadline: string;
  sendByDate: string;
  ruleCode: string;
  sourceUrl: string;
}

/**
 * Notice deadline and send-by for an insurance period ending on
 * `periodEnd`, from `CZ-OZ-2807` in force on that day (`CZ-OZ-2803-2` for
 * fixed terms that renew themselves). Null when no rule is in force.
 */
export async function noticeDatesFor(tx: Tx, periodEnd: string, code: "CZ-OZ-2807" | "CZ-OZ-2803-2" = "CZ-OZ-2807", workingDays = DEFAULT_SEND_BY_WORKING_DAYS): Promise<NoticeDates | null> {
  const rule = await legalRuleOn(tx, code, periodEnd);
  if (rule === null) {
    return null;
  }
  const params = noticeParams.parse(rule.params);
  const deadline = noticeDeadline(periodEnd, params.notice_weeks);
  return { noticeDeadline: deadline, sendByDate: sendByDate(deadline, workingDays), ruleCode: rule.code, sourceUrl: rule.sourceUrl };
}

const clawbackCapParams = z.object({ months: z.int().min(1).max(240) });

/** The CZ-ZDPZ-50 cap (months) in force on `day` — the matching SQL reads the same row. */
export async function clawbackCapMonths(tx: Tx, day: string): Promise<number | null> {
  const rule = await legalRuleOn(tx, "CZ-ZDPZ-50", day);
  return rule === null ? null : clawbackCapParams.parse(rule.params).months;
}
