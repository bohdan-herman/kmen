import "server-only";

import { recordAudit } from "@/server/audit";
import type { MemberContext } from "@/server/auth/context";
import type { Db } from "@/server/db/client";
import type { ProductLine } from "@/server/db/generated/client";
import { type Tx, withUserTx } from "@/server/db/tx";
import { fail, guarded, ok, type Result } from "@/server/errors";
import type { JobMessage } from "@/server/jobs/messages";
import { enqueueJob } from "@/server/jobs/runs";
import { foldCzech, likeLiteral } from "@/server/search/text";
import { todayInPrague } from "@/shared/calendar-day";
import { canonicalKey } from "@/shared/policy-key";

import {
  assignInput,
  confirmInput,
  createRuleInput,
  type InboxQuery,
  manualMatchInput,
  policySearchInput,
  rematchJobKey,
  reopenInput,
  resolveInput,
  ruleSchema,
  snoozeInput,
} from "../schemas";
import { ruleGroupKey } from "../suggest-rules";
import { inboxSearch, inboxWhere } from "./inbox";

/**
 * The inbox's decisions (US-22…24, architecture §9.2). Every bulk change
 * names each row's version; rows changed in the meantime come back as
 * conflicts with their current state, so the UI rolls back exactly those
 * (honest optimistic UI). Managers decide everything; an advisor decides
 * only what is assigned to them — RLS enforces the same in the database.
 * A closed period refuses every change (the period-lock trigger is the
 * backstop).
 */

export interface VersionedId {
  id: string;
  version: number;
}

export interface Conflict {
  id: string;
  /** The row as it is now, or null when the caller can no longer see it. */
  current: { status: string; version: number; changedBy: string | null } | null;
}

export interface BulkOutcome {
  updated: VersionedId[];
  conflicts: Conflict[];
}

function isManager(member: MemberContext): boolean {
  return member.role === "owner" || member.role === "manager";
}

async function closedPeriods(tx: Tx, orgId: string, ids: readonly string[]): Promise<boolean> {
  const [row] = await tx.$queryRaw<{ closed: boolean }[]>`
    SELECT EXISTS (
      SELECT 1 FROM public.exceptions e
      JOIN public.periods p ON p.org_id = e.org_id AND p.month = e.period
      WHERE e.org_id = ${orgId}::uuid AND e.id = ANY(${ids}::uuid[]) AND p.status = 'closed'
    ) AS closed`;
  return row?.closed === true;
}

async function conflictsOf(tx: Tx, orgId: string, wanted: readonly VersionedId[], updated: readonly VersionedId[]): Promise<Conflict[]> {
  const done = new Set(updated.map((item) => item.id));
  const missed = wanted.filter((item) => !done.has(item.id)).map((item) => item.id);
  if (missed.length === 0) {
    return [];
  }
  const current = await tx.exception.findMany({
    where: { orgId, id: { in: missed } },
    select: { id: true, status: true, version: true, resolvedById: true },
  });
  const deciders = await tx.profile.findMany({
    where: { id: { in: current.flatMap((row) => (row.resolvedById === null ? [] : [row.resolvedById])) } },
    select: { id: true, displayName: true },
  });
  const names = new Map(deciders.map((profile) => [profile.id, profile.displayName]));
  const byId = new Map(current.map((row) => [row.id, row]));
  return missed.map((id) => {
    const row = byId.get(id);
    return {
      id,
      current: row === undefined ? null : { status: row.status, version: row.version, changedBy: row.resolvedById === null ? null : (names.get(row.resolvedById) ?? null) },
    };
  });
}

/** Resolves open exceptions at the versions the caller saw. */
export async function resolveExceptions(db: Db, member: MemberContext, input: unknown): Promise<Result<BulkOutcome>> {
  const parsed = resolveInput.safeParse(input);
  if (!parsed.success) {
    return fail("VALIDATION");
  }
  if (parsed.data.orgId !== member.orgId) {
    return fail("NOT_FOUND");
  }
  const { items, resolution, note } = parsed.data;
  const ids = items.map((item) => item.id);
  const versions = items.map((item) => item.version);
  return guarded(() =>
    withUserTx(db, member, async (tx): Promise<Result<BulkOutcome>> => {
      if (await closedPeriods(tx, member.orgId, ids)) {
        return fail("PERIOD_CLOSED");
      }
      const updated = await tx.$queryRaw<VersionedId[]>`
        UPDATE public.exceptions e
        SET status = 'resolved', resolution = ${resolution}::public.exception_resolution, note = ${note ?? null},
            resolved_by_id = ${member.userId}::uuid, resolved_at = now(), version = e.version + 1
        FROM unnest(${ids}::uuid[], ${versions}::int[]) AS v(id, version)
        WHERE e.id = v.id AND e.org_id = ${member.orgId}::uuid AND e.version = v.version AND e.status = 'open'
        RETURNING e.id, e.version`;
      if (updated.length > 0) {
        await recordAudit(tx, member, { action: "exceptions.resolve", subjectType: "exception", subjectId: updated[0]?.id, detail: { count: updated.length, resolution } });
      }
      return ok({ updated, conflicts: await conflictsOf(tx, member.orgId, items, updated) });
    }),
  );
}

/** Undo (`u`): reopens rows the caller resolved, at the versions the resolve returned. */
export async function reopenExceptions(db: Db, member: MemberContext, input: unknown): Promise<Result<BulkOutcome>> {
  const parsed = reopenInput.safeParse(input);
  if (!parsed.success) {
    return fail("VALIDATION");
  }
  if (parsed.data.orgId !== member.orgId) {
    return fail("NOT_FOUND");
  }
  const ids = parsed.data.items.map((item) => item.id);
  const versions = parsed.data.items.map((item) => item.version);
  return guarded(() =>
    withUserTx(db, member, async (tx): Promise<Result<BulkOutcome>> => {
      if (await closedPeriods(tx, member.orgId, ids)) {
        return fail("PERIOD_CLOSED");
      }
      const updated = await tx.$queryRaw<VersionedId[]>`
        UPDATE public.exceptions e
        SET status = 'open', resolution = NULL, note = NULL, resolved_by_id = NULL, resolved_at = NULL, version = e.version + 1
        FROM unnest(${ids}::uuid[], ${versions}::int[]) AS v(id, version)
        WHERE e.id = v.id AND e.org_id = ${member.orgId}::uuid AND e.version = v.version AND e.status = 'resolved'
          AND e.resolved_by_id = ${member.userId}::uuid
        RETURNING e.id, e.version`;
      if (updated.length > 0) {
        await recordAudit(tx, member, { action: "exceptions.reopen", subjectType: "exception", subjectId: updated[0]?.id, detail: { count: updated.length } });
      }
      return ok({ updated, conflicts: await conflictsOf(tx, member.orgId, parsed.data.items, updated) });
    }),
  );
}

/** Assigns (or unassigns) open exceptions to a member of the organisation. Managers only. */
export async function assignExceptions(db: Db, member: MemberContext, input: unknown): Promise<Result<VersionedId[]>> {
  const parsed = assignInput.safeParse(input);
  if (!parsed.success) {
    return fail("VALIDATION");
  }
  if (!isManager(member) || parsed.data.orgId !== member.orgId) {
    return fail("NOT_FOUND");
  }
  const { ids, assigneeId } = parsed.data;
  return guarded(() =>
    withUserTx(db, member, async (tx): Promise<Result<VersionedId[]>> => {
      if (assigneeId !== null && (await tx.membership.count({ where: { orgId: member.orgId, userId: assigneeId } })) === 0) {
        return fail("VALIDATION", { assigneeId: ["not_a_member"] });
      }
      if (await closedPeriods(tx, member.orgId, ids)) {
        return fail("PERIOD_CLOSED");
      }
      const updated = await tx.$queryRaw<VersionedId[]>`
        UPDATE public.exceptions e SET assignee_id = ${assigneeId}::uuid, version = e.version + 1
        WHERE e.org_id = ${member.orgId}::uuid AND e.id = ANY(${ids}::uuid[]) AND e.status = 'open'
        RETURNING e.id, e.version`;
      await recordAudit(tx, member, { action: "exceptions.assign", subjectType: "exception", subjectId: updated[0]?.id ?? ids[0], detail: { count: updated.length, assigned: assigneeId !== null } });
      return ok(updated);
    }),
  );
}

const MAX_SNOOZE_DAYS = 90;

/** Snoozes open exceptions until a day in the next 90 (null wakes them). Managers only. */
export async function snoozeExceptions(db: Db, member: MemberContext, input: unknown, today = new Date()): Promise<Result<VersionedId[]>> {
  const parsed = snoozeInput.safeParse(input);
  if (!parsed.success) {
    return fail("VALIDATION");
  }
  if (!isManager(member) || parsed.data.orgId !== member.orgId) {
    return fail("NOT_FOUND");
  }
  const { ids, until } = parsed.data;
  if (until !== null) {
    const days = (Date.parse(`${until}T00:00:00Z`) - Date.parse(`${todayInPrague(today)}T00:00:00Z`)) / 86_400_000;
    if (days < 1 || days > MAX_SNOOZE_DAYS) {
      return fail("VALIDATION", { until: ["out_of_range"] });
    }
  }
  return guarded(() =>
    withUserTx(db, member, async (tx): Promise<Result<VersionedId[]>> => {
      if (await closedPeriods(tx, member.orgId, ids)) {
        return fail("PERIOD_CLOSED");
      }
      const updated = await tx.$queryRaw<VersionedId[]>`
        UPDATE public.exceptions e SET snoozed_until = ${until}::date, version = e.version + 1
        WHERE e.org_id = ${member.orgId}::uuid AND e.id = ANY(${ids}::uuid[]) AND e.status = 'open'
        RETURNING e.id, e.version`;
      return ok(updated);
    }),
  );
}

/**
 * Confirms name-similarity suggestions (US-24): each line is matched to its
 * candidate (`fuzzy_confirmed`) and the exception resolved as matched.
 */
export async function confirmSuggestedMatches(db: Db, member: MemberContext, input: unknown): Promise<Result<VersionedId[]>> {
  const parsed = confirmInput.safeParse(input);
  if (!parsed.success) {
    return fail("VALIDATION");
  }
  if (!isManager(member) || parsed.data.orgId !== member.orgId) {
    return fail("NOT_FOUND");
  }
  const { ids } = parsed.data;
  return guarded(() =>
    withUserTx(db, member, async (tx): Promise<Result<VersionedId[]>> => {
      if (await closedPeriods(tx, member.orgId, ids)) {
        return fail("PERIOD_CLOSED");
      }
      await tx.$executeRaw`
        UPDATE public.statement_lines l
        SET match_status = 'matched', match_method = 'fuzzy_confirmed', policy_id = e.policy_id, advisor_id = e.advisor_id
        FROM public.exceptions e
        WHERE e.org_id = ${member.orgId}::uuid AND e.id = ANY(${ids}::uuid[]) AND e.kind = 'suggested_match'
          AND e.status = 'open' AND e.policy_id IS NOT NULL AND l.id = e.line_id`;
      const updated = await tx.$queryRaw<VersionedId[]>`
        UPDATE public.exceptions e
        SET status = 'resolved', resolution = 'matched', resolved_by_id = ${member.userId}::uuid, resolved_at = now(), version = e.version + 1
        WHERE e.org_id = ${member.orgId}::uuid AND e.id = ANY(${ids}::uuid[]) AND e.kind = 'suggested_match'
          AND e.status = 'open' AND e.policy_id IS NOT NULL
        RETURNING e.id, e.version`;
      if (updated.length > 0) {
        await recordAudit(tx, member, { action: "exceptions.confirm_suggestions", subjectType: "exception", subjectId: updated[0]?.id, detail: { count: updated.length } });
      }
      return ok(updated);
    }),
  );
}

/**
 * Matches an unknown or suggested line to a policy the manager picked
 * (`manual`). The policy must be the same insurer's; a missing payment the
 * line now pays is resolved with it.
 */
export async function matchLineManually(db: Db, member: MemberContext, input: unknown): Promise<Result<VersionedId>> {
  const parsed = manualMatchInput.safeParse(input);
  if (!parsed.success) {
    return fail("VALIDATION");
  }
  if (!isManager(member) || parsed.data.orgId !== member.orgId) {
    return fail("NOT_FOUND");
  }
  const { exceptionId, policyId } = parsed.data;
  return guarded(() =>
    withUserTx(db, member, async (tx): Promise<Result<VersionedId>> => {
      const exception = await tx.exception.findFirst({
        where: { id: exceptionId, orgId: member.orgId, status: "open", kind: { in: ["unknown_policy", "suggested_match"] }, lineId: { not: null } },
        select: { lineId: true, insurerId: true, period: true },
      });
      const policy = await tx.policy.findFirst({ where: { id: policyId, orgId: member.orgId }, select: { id: true, insurerId: true, advisorId: true } });
      if (exception === null || exception.lineId === null || policy === null) {
        return fail("NOT_FOUND");
      }
      if (policy.insurerId !== exception.insurerId) {
        return fail("VALIDATION", { policyId: ["other_insurer"] });
      }
      if (await closedPeriods(tx, member.orgId, [exceptionId])) {
        return fail("PERIOD_CLOSED");
      }
      await tx.statementLine.update({
        where: { id: exception.lineId },
        data: { matchStatus: "matched", matchMethod: "manual", policyId: policy.id, advisorId: policy.advisorId },
        select: { id: true },
      });
      const [updated] = await tx.$queryRaw<VersionedId[]>`
        UPDATE public.exceptions e
        SET status = 'resolved', resolution = 'matched', policy_id = ${policy.id}::uuid, advisor_id = ${policy.advisorId}::uuid,
            resolved_by_id = ${member.userId}::uuid, resolved_at = now(), version = e.version + 1
        WHERE e.id = ${exceptionId}::uuid AND e.org_id = ${member.orgId}::uuid
        RETURNING e.id, e.version`;
      await tx.$executeRaw`
        UPDATE public.exceptions e
        SET status = 'resolved', resolution = 'matched', resolved_by_id = ${member.userId}::uuid, resolved_at = now(), version = e.version + 1
        WHERE e.org_id = ${member.orgId}::uuid AND e.kind = 'missing_payment' AND e.status = 'open'
          AND e.policy_id = ${policy.id}::uuid AND e.period = ${exception.period}::date`;
      await recordAudit(tx, member, { action: "exceptions.match_manually", subjectType: "exception", subjectId: exceptionId, detail: { policyId: policy.id } });
      return updated === undefined ? fail("CONFLICT") : ok(updated);
    }),
  );
}

export interface PolicyOptionDto {
  policyId: string;
  number: string;
  clientName: string;
  productLine: ProductLine;
}

/** Policies of one insurer by number prefix or client name, for the manual match combobox. */
export async function searchPolicies(db: Db, member: MemberContext, input: unknown): Promise<Result<PolicyOptionDto[]>> {
  const parsed = policySearchInput.safeParse(input);
  if (!parsed.success) {
    return fail("VALIDATION");
  }
  if (!isManager(member) || parsed.data.orgId !== member.orgId) {
    return fail("NOT_FOUND");
  }
  const { insurerId, q } = parsed.data;
  const key = canonicalKey(q);
  return withUserTx(db, member, async (tx) => {
    const folded = await foldCzech(tx, q);
    const policies = await tx.policy.findMany({
      where: {
        orgId: member.orgId,
        insurerId,
        OR: [...(key === "" ? [] : [{ policyKey: { startsWith: key } }]), { client: { nameSearch: { contains: likeLiteral(folded), mode: "insensitive" as const } } }],
      },
      select: { id: true, policyNumber: true, productLine: true, client: { select: { displayName: true } } },
      orderBy: { policyKey: "asc" },
      take: 10,
    });
    return ok(policies.map((policy) => ({ policyId: policy.id, number: policy.policyNumber, clientName: policy.client.displayName, productLine: policy.productLine })));
  });
}

export interface RuleCreated {
  rulesVersion: number;
  lineCount: number;
  message: JobMessage | null;
}

/**
 * "Make it a rule" (US-23): adds the group's suggested rule(s) after the
 * insurer's rules, bumps `rules_version` and queues the re-match, which
 * clears the group. The rules come from the group's stored suggestion,
 * never from the client; `expectedCount` guards against a group that
 * changed since the preview.
 */
export async function createRuleFromGroup(db: Db, member: MemberContext, input: unknown): Promise<Result<RuleCreated>> {
  const parsed = createRuleInput.safeParse(input);
  if (!parsed.success) {
    return fail("VALIDATION");
  }
  if (!isManager(member) || parsed.data.orgId !== member.orgId) {
    return fail("NOT_FOUND");
  }
  const { groupKey, expectedCount } = parsed.data;
  const query: InboxQuery = parsed.data;
  return guarded(() =>
    withUserTx(db, member, async (tx): Promise<Result<RuleCreated>> => {
      const sample = await tx.exception.findFirst({
        where: { orgId: member.orgId, groupKey, status: "open" },
        orderBy: { period: "desc" },
        select: { insurerId: true, detail: true, period: true },
      });
      if (sample === null) {
        return fail("NOT_FOUND");
      }
      const detail = sample.detail;
      const rules = ruleSchema
        .array()
        .min(1)
        .max(2)
        .safeParse(typeof detail === "object" && detail !== null && "suggestedRules" in detail ? detail.suggestedRules : null);
      if (!rules.success || ruleGroupKey(sample.insurerId, rules.data) !== groupKey) {
        return fail("VALIDATION", { groupKey: ["no_suggestion"] });
      }
      // The rows the inbox showed: its period and filters, awake rows only (QA-11).
      const period = query.period ?? sample.period.toISOString().slice(0, 7);
      const shown = inboxWhere(member, period, query, await inboxSearch(tx, query.q));
      const count = await tx.exception.count({ where: { AND: [shown, { groupKey }] } });
      if (count !== expectedCount) {
        return fail("CONFLICT");
      }
      await tx.$queryRaw`SELECT id FROM public.insurers WHERE id = ${sample.insurerId}::uuid FOR UPDATE`;
      // A double submit or a retry before the re-match job ran: the rules are already there (QA-14).
      const existing = await tx.normalizationRule.count({
        where: { orgId: member.orgId, insurerId: sample.insurerId, active: true, OR: rules.data.map((rule) => ({ op: rule.op, arg: rule.arg })) },
      });
      if (existing >= rules.data.length) {
        return fail("CONFLICT");
      }
      const last = await tx.normalizationRule.findFirst({ where: { orgId: member.orgId, insurerId: sample.insurerId }, orderBy: { position: "desc" }, select: { position: true } });
      await tx.normalizationRule.createMany({
        data: rules.data.map((rule, index) => ({
          orgId: member.orgId,
          insurerId: sample.insurerId,
          position: (last?.position ?? 0) + index + 1,
          op: rule.op,
          arg: rule.arg,
          createdFromGroupKey: groupKey,
          createdById: member.userId,
        })),
      });
      const insurer = await tx.insurer.update({ where: { id: sample.insurerId }, data: { rulesVersion: { increment: 1 } }, select: { rulesVersion: true } });
      await recordAudit(tx, member, { action: "rules.create", subjectType: "insurer", subjectId: sample.insurerId, detail: { rulesVersion: insurer.rulesVersion, lines: count } });
      const job = await enqueueJob(tx, member, {
        type: "rematch_insurer",
        idempotencyKey: rematchJobKey(sample.insurerId, insurer.rulesVersion),
        payload: { insurerId: sample.insurerId, rulesVersion: insurer.rulesVersion },
        subjectId: sample.insurerId,
      });
      return ok({ rulesVersion: insurer.rulesVersion, lineCount: count, message: job.message });
    }),
  );
}
