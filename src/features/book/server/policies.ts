import "server-only";

import { loadNoticeRules, sendByMarginDays } from "@/features/legal/server/notice-rules";
import { recordAudit } from "@/server/audit";
import type { MemberContext } from "@/server/auth/context";
import type { Db } from "@/server/db/client";
import type { Prisma } from "@/server/db/generated/client";
import { type Tx, withUserTx } from "@/server/db/tx";
import { type ErrorCode, expectedDbError, fail, type FieldErrors, ok, type Result } from "@/server/errors";
import { dateOf } from "@/shared/calendar-day";
import { fieldErrorsOf } from "@/shared/field-errors";
import { canonicalKey } from "@/shared/policy-key";

import { bulkAssignSchema, inlineEditSchema, type PolicyInput, policyInputSchema, updatePolicyInputSchema } from "../schemas";
import { policyCitation } from "./notice";
import { ROW_SELECT, toRowDto, type PolicyRowDto } from "./query";

/**
 * Writes to the book (US-31, US-30 bulk assign). Every write states the
 * version it was based on; the notice deadline and send-by are recomputed
 * from the legal rules on every save. RLS repeats each rule: an advisor
 * writes only their own book and cannot hand a policy to someone else.
 */

/** A version conflict carries the row as it is now and who changed it (03 §9.2). */
export interface VersionConflict {
  ok: false;
  code: "VERSION_CONFLICT";
  current: PolicyRowDto;
  /** Null for advisors: the audit log, which names the colleague, is for managers. */
  changedBy: string | null;
}

export type WriteResult<T> = Result<T> | VersionConflict;

const POLICY_KEY_MAX = 40;

async function noticeFields(tx: Tx, orgId: string, input: PolicyInput): Promise<{ noticeDeadline: Date | null; sendByDate: Date | null }> {
  const [rules, margin] = await Promise.all([loadNoticeRules(tx), sendByMarginDays(tx, orgId)]);
  const citation = policyCitation(rules, input, margin);
  return citation === null
    ? { noticeDeadline: null, sendByDate: null }
    : { noticeDeadline: dateOf(citation.noticeDeadline), sendByDate: dateOf(citation.sendByDate) };
}

function policyKeyOf(input: PolicyInput): { ok: true; key: string } | { ok: false; errors: FieldErrors } {
  const key = canonicalKey(input.policyNumber);
  if (key === "" || key.length > POLICY_KEY_MAX) {
    return { ok: false, errors: { policyNumber: ["number_invalid"] } };
  }
  return { ok: true, key };
}

/**
 * Insurer, advisor and an existing client must be this organisation's. An
 * advisor files for their own clients only, although they may read the client
 * of a colleague's policy they hold (ADR 0021); saving that policy keeps its
 * current client (`keptClientId`).
 */
async function checkReferences(tx: Tx, member: MemberContext, input: PolicyInput, keptClientId: string | null = null): Promise<FieldErrors | null> {
  const orgId = member.orgId;
  const kept = input.client.mode === "existing" && input.client.clientId === keptClientId;
  const book = member.role === "advisor" && !kept ? { advisorId: member.advisorId ?? "" } : {};
  const [insurer, advisor, client] = await Promise.all([
    tx.insurer.findFirst({ where: { id: input.insurerId, orgId }, select: { id: true } }),
    tx.advisor.findFirst({ where: { id: input.advisorId, orgId, active: true }, select: { id: true } }),
    input.client.mode === "existing" ? tx.client.findFirst({ where: { id: input.client.clientId, orgId, ...book }, select: { id: true } }) : Promise.resolve({ id: "" }),
  ]);
  const errors: FieldErrors = {};
  if (insurer === null) {
    errors.insurerId = ["insurer_required"];
  }
  if (advisor === null) {
    errors.advisorId = ["advisor_required"];
  }
  if (client === null) {
    errors["client.clientId"] = ["client_required"];
  }
  return Object.keys(errors).length === 0 ? null : errors;
}

async function clientIdFor(tx: Tx, member: MemberContext, input: PolicyInput): Promise<string> {
  if (input.client.mode === "existing") {
    return input.client.clientId;
  }
  const client = await tx.client.create({
    data: { orgId: member.orgId, advisorId: input.advisorId, ...input.client.client },
    select: { id: true },
  });
  await recordAudit(tx, member, { action: "client.create", subjectType: "client", subjectId: client.id });
  return client.id;
}

function policyData(input: PolicyInput, key: string) {
  return {
    insurerId: input.insurerId,
    advisorId: input.advisorId,
    productLine: input.productLine,
    policyNumber: input.policyNumber,
    policyKey: key,
    status: input.status,
    termKind: input.termKind,
    startDate: dateOf(input.startDate),
    endDate: input.endDate === null ? null : dateOf(input.endDate),
    endReason: input.status === "ended" ? input.endReason : null,
    currentPeriodStart: dateOf(input.currentPeriodStart),
    currentPeriodEnd: dateOf(input.currentPeriodEnd),
    paymentFrequency: input.paymentFrequency,
    premiumAnnualMinor: BigInt(input.premiumAnnualMinor),
    vehicleCount: input.vehicleCount,
    note: input.note,
  };
}

/** Advisors work in their own book only (architecture §6.2); RLS enforces the same. */
function advisorMayUse(member: MemberContext, advisorId: string): boolean {
  return member.role !== "advisor" || member.advisorId === advisorId;
}

function asDbFailure(error: unknown): { ok: false; code: ErrorCode; fieldErrors?: FieldErrors } {
  const code = expectedDbError(error);
  if (code === undefined) {
    throw error;
  }
  // The only unique key a policy write can hit is (org, insurer, policy key).
  return code === "CONFLICT" ? fail("CONFLICT", { policyNumber: ["duplicate"] }) : fail(code);
}

/**
 * Creates a policy (and, when asked, its new client in the same transaction).
 * A duplicate number at the same insurer answers CONFLICT with the existing
 * policy's id under `duplicateOf` when the caller may open it (04 §7 "Open it").
 */
export async function createPolicy(db: Db, member: MemberContext, raw: unknown): Promise<Result<{ id: string }>> {
  const parsed = policyInputSchema.safeParse(raw);
  if (!parsed.success) {
    return fail("VALIDATION", fieldErrorsOf(parsed.error));
  }
  const input = parsed.data;
  const key = policyKeyOf(input);
  if (!key.ok) {
    return fail("VALIDATION", key.errors);
  }
  if (!advisorMayUse(member, input.advisorId)) {
    return fail("VALIDATION", { advisorId: ["advisor_own"] });
  }
  try {
    return await withUserTx(db, member, async (tx): Promise<Result<{ id: string }>> => {
      const referenceErrors = await checkReferences(tx, member, input);
      if (referenceErrors !== null) {
        return fail("VALIDATION", referenceErrors);
      }
      const duplicate = await tx.policy.findFirst({ where: { orgId: member.orgId, insurerId: input.insurerId, policyKey: key.key }, select: { id: true } });
      if (duplicate !== null) {
        return fail("CONFLICT", { policyNumber: ["duplicate"], duplicateOf: [duplicate.id] });
      }
      const clientId = await clientIdFor(tx, member, input);
      const created = await tx.policy.create({
        data: { orgId: member.orgId, clientId, ...policyData(input, key.key), ...(await noticeFields(tx, member.orgId, input)) },
        select: { id: true },
      });
      await recordAudit(tx, member, { action: "policy.create", subjectType: "policy", subjectId: created.id });
      return ok({ id: created.id });
    });
  } catch (error) {
    return asDbFailure(error);
  }
}

async function conflictFor(tx: Tx, member: MemberContext, id: string): Promise<VersionConflict | ReturnType<typeof fail> | null> {
  const current = await tx.policy.findFirst({ where: { id, orgId: member.orgId }, select: ROW_SELECT });
  if (current === null) {
    return null;
  }
  // Since ADR 0021 an advisor may read a policy outside their book (an assigned
  // deadline) that they may not write: that is a refusal, not a stale version (QA-06).
  if (member.role === "advisor" && current.advisorId !== member.advisorId) {
    return fail("FORBIDDEN");
  }
  let changedBy: string | null = null;
  if (member.role !== "advisor") {
    const event = await tx.auditEvent.findFirst({
      where: { orgId: member.orgId, subjectType: "policy", subjectId: id },
      orderBy: { createdAt: "desc" },
      select: { actorId: true },
    });
    const actor = event?.actorId == null ? null : await tx.profile.findFirst({ where: { id: event.actorId }, select: { displayName: true } });
    changedBy = actor?.displayName ?? null;
  }
  return { ok: false, code: "VERSION_CONFLICT", current: toRowDto(current), changedBy };
}

/** Thrown inside a transaction to roll it back when the row moved on (e.g. a new client is not kept). */
class StaleVersion extends Error {
  constructor() {
    super("stale version");
  }
}

/** Saves the policy form against the version the user opened (US-31). */
export async function updatePolicy(db: Db, member: MemberContext, raw: unknown): Promise<WriteResult<{ id: string }>> {
  const parsed = updatePolicyInputSchema.safeParse(raw);
  if (!parsed.success) {
    return fail("VALIDATION", fieldErrorsOf(parsed.error));
  }
  const { id, version, policy: input } = parsed.data;
  const key = policyKeyOf(input);
  if (!key.ok) {
    return fail("VALIDATION", key.errors);
  }
  try {
    return await withUserTx(db, member, async (tx): Promise<WriteResult<{ id: string }>> => {
      const existing = await tx.policy.findFirst({ where: { id, orgId: member.orgId }, select: { advisorId: true, clientId: true } });
      if (existing === null) {
        return fail("NOT_FOUND");
      }
      if (!advisorMayUse(member, existing.advisorId) || !advisorMayUse(member, input.advisorId)) {
        return fail("VALIDATION", { advisorId: ["advisor_own"] });
      }
      const referenceErrors = await checkReferences(tx, member, input, existing.clientId);
      if (referenceErrors !== null) {
        return fail("VALIDATION", referenceErrors);
      }
      const clientId = await clientIdFor(tx, member, input);
      const { count } = await tx.policy.updateMany({
        where: { id, orgId: member.orgId, version },
        data: { clientId, ...policyData(input, key.key), ...(await noticeFields(tx, member.orgId, input)), version: { increment: 1 } },
      });
      if (count === 0) {
        throw new StaleVersion();
      }
      await recordAudit(tx, member, { action: "policy.update", subjectType: "policy", subjectId: id, detail: { form: true } });
      return ok({ id });
    });
  } catch (error) {
    if (error instanceof StaleVersion) {
      return (await withUserTx(db, member, (tx) => conflictFor(tx, member, id))) ?? fail("NOT_FOUND");
    }
    return asDbFailure(error);
  }
}

/**
 * Inline edit of the premium or the advisor (03 §9.2): optimistic in the UI,
 * checked against the version here. Only managers move a policy to another
 * advisor; an advisor's attempt is refused here and by RLS.
 */
export async function editPolicyInline(db: Db, member: MemberContext, raw: unknown): Promise<WriteResult<PolicyRowDto>> {
  const parsed = inlineEditSchema.safeParse(raw);
  if (!parsed.success) {
    return fail("VALIDATION", fieldErrorsOf(parsed.error));
  }
  const edit = parsed.data;
  if (edit.field === "advisor" && member.role === "advisor") {
    return fail("FORBIDDEN");
  }
  try {
    return await withUserTx(db, member, async (tx): Promise<WriteResult<PolicyRowDto>> => {
      if (edit.field === "advisor" && (await tx.advisor.findFirst({ where: { id: edit.advisorId, orgId: member.orgId, active: true }, select: { id: true } })) === null) {
        return fail("VALIDATION", { advisorId: ["advisor_required"] });
      }
      const data: Prisma.PolicyUpdateManyMutationInput & { advisorId?: string } =
        edit.field === "premium" ? { premiumAnnualMinor: BigInt(edit.premiumAnnualMinor) } : { advisorId: edit.advisorId };
      const { count } = await tx.policy.updateMany({
        where: { id: edit.id, orgId: member.orgId, version: edit.version },
        data: { ...data, version: { increment: 1 } },
      });
      if (count === 0) {
        return (await conflictFor(tx, member, edit.id)) ?? fail("NOT_FOUND");
      }
      await recordAudit(tx, member, { action: "policy.update", subjectType: "policy", subjectId: edit.id, detail: { field: edit.field } });
      const row = await tx.policy.findFirst({ where: { id: edit.id, orgId: member.orgId }, select: ROW_SELECT });
      // A manager always reads back what they wrote; an advisor's own premium edit stays in their book.
      return row === null ? fail("NOT_FOUND") : ok(toRowDto(row));
    });
  } catch (error) {
    return asDbFailure(error);
  }
}

/** Bulk "assign advisor" (managers): one statement for up to 1,000 policies; returns how many changed. */
export async function bulkAssignAdvisor(db: Db, member: MemberContext, raw: unknown): Promise<Result<{ updated: number }>> {
  const parsed = bulkAssignSchema.safeParse(raw);
  if (!parsed.success) {
    return fail("VALIDATION", fieldErrorsOf(parsed.error));
  }
  if (member.role === "advisor") {
    return fail("FORBIDDEN");
  }
  const { policyIds, advisorId } = parsed.data;
  return withUserTx(db, member, async (tx): Promise<Result<{ updated: number }>> => {
    if ((await tx.advisor.findFirst({ where: { id: advisorId, orgId: member.orgId, active: true }, select: { id: true } })) === null) {
      return fail("VALIDATION", { advisorId: ["advisor_required"] });
    }
    const { count } = await tx.policy.updateMany({
      where: { orgId: member.orgId, id: { in: [...new Set(policyIds)] } },
      data: { advisorId, version: { increment: 1 } },
    });
    await recordAudit(tx, member, { action: "policy.bulk_assign", subjectType: "advisor", subjectId: advisorId, detail: { count } });
    return ok({ updated: count });
  });
}
