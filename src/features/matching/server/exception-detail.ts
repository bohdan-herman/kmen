import "server-only";

import { z } from "zod";

import type { MemberContext } from "@/server/auth/context";
import type { Db } from "@/server/db/client";
import type { ExceptionResolution, ExceptionStatus, LineKind, ProductLine } from "@/server/db/generated/client";
import { withUserTx } from "@/server/db/tx";
import { fail, ok, type Result } from "@/server/errors";
import { instalmentDue } from "@/shared/commission";
import type { NormalizationRule } from "@/shared/policy-key";

import { type Explanation, explainLine, explainMissing, LINE_HIDDEN, rulesOf } from "../explain";
import { exceptionIdInput, type InboxExceptionKind, matchReasonSchema, missingDetailSchema } from "../schemas";

/**
 * One exception for the detail pane (04-screens §6, 03 §30): the explanation
 * sentences, the source row as the file had it, the policy (or the candidate
 * a suggestion points at) and the policy's payments of the last five months.
 */

export interface PolicySummaryDto {
  policyId: string;
  number: string;
  clientName: string;
  productLine: ProductLine;
  advisorName: string;
  frequency: string;
  premiumAnnualMinor: number;
  status: string;
}

export interface ExceptionDetailDto {
  id: string;
  version: number;
  kind: InboxExceptionKind;
  status: ExceptionStatus;
  resolution: ExceptionResolution | null;
  groupKey: string;
  insurerId: string;
  insurerCode: string;
  insurerName: string;
  period: string;
  expectedMinor: number | null;
  actualMinor: number | null;
  deltaMinor: number | null;
  explanation: Explanation;
  rules: NormalizationRule[];
  /** Name similarity of a suggestion (0–1) and the premium difference against the candidate's instalment. */
  suggestion: { nameScore: number; premiumDeltaShare: number | null } | null;
  /** The statement line with the values the server parsed from it (dates and premium read as such, M9 review M2). */
  line: { lineId: string; lineNo: number; importId: string; kind: LineKind; raw: Record<string, string>; lineDate: string | null; premiumBaseMinor: number | null } | null;
  /** The matched policy, or the candidate of a suggestion (`isCandidate`). */
  policy: (PolicySummaryDto & { isCandidate: boolean }) | null;
  /**
   * The policy's last five months (03 §30, M9 review M6): what was matched,
   * whether an instalment was due at all, and whether a line arrived under
   * another number (an open unknown-number or suggested-match exception for
   * the policy). Only a due, unpaid month with nothing elsewhere is missing.
   */
  history: { month: string; paidMinor: number | null; expected: boolean; elsewhere: boolean }[];
  assigneeName: string | null;
  snoozedUntil: string | null;
  note: string | null;
  canDecide: boolean;
}

const rawSchema = z.record(z.string(), z.string());

function monthsBefore(period: string, count: number): string[] {
  const [year = 0, month = 1] = period.split("-").map(Number);
  return Array.from({ length: count }, (_, index) => {
    const date = new Date(Date.UTC(year, month - 1 - (count - 1 - index), 1));
    return date.toISOString().slice(0, 7);
  });
}

export async function getExceptionDetail(db: Db, member: MemberContext, input: unknown): Promise<Result<ExceptionDetailDto>> {
  const parsed = exceptionIdInput.safeParse(input);
  if (!parsed.success) {
    return fail("VALIDATION");
  }
  if (parsed.data.orgId !== member.orgId) {
    return fail("NOT_FOUND");
  }
  return withUserTx(db, member, async (tx): Promise<Result<ExceptionDetailDto>> => {
    const row = await tx.exception.findFirst({
      where: { id: parsed.data.id, orgId: member.orgId },
      select: {
        id: true,
        version: true,
        kind: true,
        lineId: true,
        status: true,
        resolution: true,
        groupKey: true,
        period: true,
        insurerId: true,
        expectedAmountMinor: true,
        actualAmountMinor: true,
        amountDeltaMinor: true,
        detail: true,
        note: true,
        snoozedUntil: true,
        assigneeId: true,
        insurer: { select: { shortCode: true, name: true } },
        assignee: { select: { displayName: true } },
        line: { select: { id: true, lineNo: true, importId: true, kind: true, raw: true, amountMinor: true, matchReason: true, lineDate: true, premiumBaseMinor: true } },
        policy: {
          select: {
            id: true,
            policyNumber: true,
            productLine: true,
            paymentFrequency: true,
            premiumAnnualMinor: true,
            status: true,
            startDate: true,
            endDate: true,
            client: { select: { displayName: true } },
            advisor: { select: { displayName: true } },
          },
        },
      },
    });
    if (row === null) {
      return fail("NOT_FOUND");
    }
    const period = row.period.toISOString().slice(0, 7);
    // RLS shows an advisor only lines paid to their book; for an unmatched line of their exception the
    // exception's own detail is the line's match reason (copied by the matching job), so explain from it.
    const lineHidden = row.lineId !== null && row.line === null;
    const reason = row.line !== null ? matchReasonSchema.safeParse(row.line.matchReason) : lineHidden ? matchReasonSchema.safeParse(row.detail) : null;
    const missing = row.kind === "missing_payment" ? missingDetailSchema.safeParse(row.detail) : null;
    const explanation: Explanation =
      missing?.success === true
        ? explainMissing(missing.data)
        : lineHidden && reason?.success !== true
          ? LINE_HIDDEN
          : explainLine(reason?.success === true ? reason.data : null, Number(row.line?.amountMinor ?? row.actualAmountMinor ?? 0n));
    const suggestion = reason?.success === true && reason.data.step === "suggestion" ? reason.data : null;

    const months = monthsBefore(period, 5);
    const window = { gte: new Date(`${months[0] ?? period}-01T00:00:00Z`), lte: row.period };
    const [history, unmatched] =
      row.policy === null
        ? [[], []]
        : await Promise.all([
            tx.statementLine.groupBy({
              by: ["period"],
              where: { orgId: member.orgId, policyId: row.policy.id, matchStatus: "matched", period: window },
              _sum: { amountMinor: true },
            }),
            tx.exception.groupBy({
              by: ["period"],
              where: { orgId: member.orgId, policyId: row.policy.id, kind: { in: ["unknown_policy", "suggested_match"] }, period: window },
            }),
          ]);
    const paid = new Map(history.map((item) => [item.period.toISOString().slice(0, 7), Number(item._sum.amountMinor ?? 0n)]));
    const elsewhere = new Set(unmatched.map((item) => item.period.toISOString().slice(0, 7)));
    const policy = row.policy;
    const monthHistory =
      policy === null
        ? []
        : months.map((month) => ({
            month,
            paidMinor: paid.get(month) ?? null,
            expected: instalmentDue(policy.startDate.toISOString().slice(0, 10), policy.endDate === null ? null : policy.endDate.toISOString().slice(0, 10), policy.paymentFrequency, `${month}-01`),
            elsewhere: elsewhere.has(month),
          }));

    return ok({
      id: row.id,
      version: row.version,
      kind: row.kind,
      status: row.status,
      resolution: row.resolution,
      groupKey: row.groupKey,
      insurerId: row.insurerId,
      insurerCode: row.insurer.shortCode,
      insurerName: row.insurer.name,
      period,
      expectedMinor: row.expectedAmountMinor === null ? null : Number(row.expectedAmountMinor),
      actualMinor: row.actualAmountMinor === null ? null : Number(row.actualAmountMinor),
      deltaMinor: row.amountDeltaMinor === null ? null : Number(row.amountDeltaMinor),
      explanation,
      rules: rulesOf(reason?.success === true ? reason.data : null),
      suggestion:
        suggestion === null
          ? null
          : {
              nameScore: suggestion.nameScore,
              premiumDeltaShare:
                suggestion.premiumBaseMinor === null || suggestion.instalmentMinor === 0
                  ? null
                  : (suggestion.premiumBaseMinor - suggestion.instalmentMinor) / suggestion.instalmentMinor,
            },
      line:
        row.line === null
          ? null
          : {
              lineId: row.line.id,
              lineNo: row.line.lineNo,
              importId: row.line.importId,
              kind: row.line.kind,
              raw: rawSchema.catch({}).parse(row.line.raw),
              lineDate: row.line.lineDate === null ? null : row.line.lineDate.toISOString().slice(0, 10),
              premiumBaseMinor: row.line.premiumBaseMinor === null ? null : Number(row.line.premiumBaseMinor),
            },
      policy:
        row.policy === null
          ? null
          : {
              policyId: row.policy.id,
              number: row.policy.policyNumber,
              clientName: row.policy.client.displayName,
              productLine: row.policy.productLine,
              advisorName: row.policy.advisor.displayName,
              frequency: row.policy.paymentFrequency,
              premiumAnnualMinor: Number(row.policy.premiumAnnualMinor),
              status: row.policy.status,
              isCandidate: row.kind === "suggested_match" || row.kind === "unknown_policy",
            },
      history: monthHistory,
      assigneeName: row.assignee?.displayName ?? null,
      snoozedUntil: row.snoozedUntil === null ? null : row.snoozedUntil.toISOString().slice(0, 10),
      note: row.note,
      canDecide: member.role === "owner" || member.role === "manager" || row.assigneeId === member.userId,
    });
  });
}
