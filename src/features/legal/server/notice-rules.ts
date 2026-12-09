import "server-only";

import type { Tx } from "@/server/db/tx";
import { dayOf } from "@/shared/calendar-day";

import { DEFAULT_SEND_BY_WORKING_DAYS } from "./rules";
import { NOTICE_RULE_CODES, type NoticeRuleCode, type NoticeRuleDto, noticeRuleParamsSchema } from "../citation";

/**
 * Every version of the notice rules (`CZ-OZ-2807`, `CZ-OZ-2803-2`): a handful
 * of rows, loaded once per request so lists of deadlines compute their
 * citations in memory. Parameters are validated before anything uses them.
 */
export async function loadNoticeRules(tx: Tx): Promise<NoticeRuleDto[]> {
  const rows = await tx.legalRule.findMany({
    where: { code: { in: [...NOTICE_RULE_CODES] } },
    select: { code: true, titleCs: true, titleEn: true, summaryEn: true, params: true, effectiveFrom: true, effectiveTo: true, sourceUrl: true, verifiedOn: true },
    orderBy: [{ code: "asc" }, { effectiveFrom: "asc" }],
  });
  return rows.map((row) => ({
    code: row.code as NoticeRuleCode,
    titleCs: row.titleCs,
    titleEn: row.titleEn,
    summaryEn: row.summaryEn,
    noticeWeeks: noticeRuleParamsSchema.parse(row.params).notice_weeks,
    effectiveFrom: dayOf(row.effectiveFrom),
    effectiveTo: row.effectiveTo === null ? null : dayOf(row.effectiveTo),
    sourceUrl: row.sourceUrl,
    verifiedOn: dayOf(row.verifiedOn),
  }));
}

/** Working days between send-by and the deadline, set per organisation (ADR 0013). */
export async function sendByMarginDays(tx: Tx, orgId: string): Promise<number> {
  const org = await tx.organization.findFirst({ where: { id: orgId }, select: { noticeSendByMarginDays: true } });
  return org?.noticeSendByMarginDays ?? DEFAULT_SEND_BY_WORKING_DAYS;
}
