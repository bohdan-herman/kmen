import "server-only";

import { recordAudit } from "@/server/audit";
import type { MemberContext } from "@/server/auth/context";
import type { Db } from "@/server/db/client";
import { type Tx, withUserTx } from "@/server/db/tx";
import { fail, ok, type Result } from "@/server/errors";
import type { JobMessage } from "@/server/jobs/messages";
import { enqueueJob } from "@/server/jobs/runs";
import type { NormalizationOp } from "@/shared/policy-key";

import { moveRuleInput, rematchJobKey, setRuleActiveInput } from "../schemas";

/**
 * Normalisation rules per insurer (US-23, 04-screens §11 "Pravidla"):
 * list, reorder, enable and disable. Every change bumps the insurer's
 * `rules_version`, is audited and queues a re-match of the insurer's open
 * imports (`rematch:{insurerId}:{version}`), whose message the caller sends
 * after the commit. Managers and owners only; RLS repeats the check.
 */

export interface RuleDto {
  ruleId: string;
  position: number;
  op: NormalizationOp;
  arg: string | null;
  active: boolean;
}

export interface InsurerRulesDto {
  insurerId: string;
  shortCode: string;
  name: string;
  rulesVersion: number;
  rules: RuleDto[];
  /** A number as this insurer's latest statement printed it: the test field's placeholder (M9 review m23). */
  numberExample: string | null;
}

export interface RuleChange {
  rulesVersion: number;
  message: JobMessage | null;
}

function isManager(member: MemberContext): boolean {
  return member.role === "owner" || member.role === "manager";
}

export async function listInsurerRules(db: Db, member: MemberContext): Promise<Result<InsurerRulesDto[]>> {
  if (!isManager(member)) {
    return fail("NOT_FOUND");
  }
  return withUserTx(db, member, async (tx) => {
    // The first line of each insurer's latest ready import: one index lookup per insurer, never a scan of the lines.
    const examples = await tx.$queryRaw<{ insurer_id: string; example: string | null }[]>`
      SELECT n.id AS insurer_id,
             (SELECT l.policy_number_raw FROM public.statement_lines l
              WHERE l.import_id = (SELECT i.id FROM public.statement_imports i
                                   WHERE i.org_id = n.org_id AND i.insurer_id = n.id AND i.status = 'ready'
                                   ORDER BY i.created_at DESC LIMIT 1)
              ORDER BY l.line_no LIMIT 1) AS example
      FROM public.insurers n
      WHERE n.org_id = ${member.orgId}::uuid AND n.active`;
    const exampleOf = new Map(examples.map((row) => [row.insurer_id, row.example]));
    const insurers = await tx.insurer.findMany({
      where: { orgId: member.orgId, active: true },
      select: {
        id: true,
        shortCode: true,
        name: true,
        rulesVersion: true,
        normalizationRules: { select: { id: true, position: true, op: true, arg: true, active: true }, orderBy: [{ position: "asc" }, { id: "asc" }] },
      },
      orderBy: { shortCode: "asc" },
    });
    return ok(
      insurers.map((insurer) => ({
        insurerId: insurer.id,
        shortCode: insurer.shortCode,
        name: insurer.name,
        rulesVersion: insurer.rulesVersion,
        rules: insurer.normalizationRules.map((rule) => ({ ruleId: rule.id, position: rule.position, op: rule.op, arg: rule.arg, active: rule.active })),
        numberExample: exampleOf.get(insurer.id) ?? null,
      })),
    );
  });
}

/** Bumps the insurer's rules version, audits the change and records the re-match job. */
async function ruleChanged(tx: Tx, member: MemberContext, insurerId: string, action: string, ruleId: string): Promise<RuleChange> {
  const insurer = await tx.insurer.update({ where: { id: insurerId }, data: { rulesVersion: { increment: 1 } }, select: { rulesVersion: true } });
  await recordAudit(tx, member, { action, subjectType: "normalization_rule", subjectId: ruleId, detail: { insurerId, rulesVersion: insurer.rulesVersion } });
  const job = await enqueueJob(tx, member, {
    type: "rematch_insurer",
    idempotencyKey: rematchJobKey(insurerId, insurer.rulesVersion),
    payload: { insurerId, rulesVersion: insurer.rulesVersion },
    subjectId: insurerId,
  });
  return { rulesVersion: insurer.rulesVersion, message: job.message };
}

/** Swaps a rule with its neighbour above or below; positions are renumbered 1…n. */
export async function moveRule(db: Db, member: MemberContext, input: unknown): Promise<Result<RuleChange>> {
  const parsed = moveRuleInput.safeParse(input);
  if (!parsed.success) {
    return fail("VALIDATION");
  }
  if (!isManager(member) || parsed.data.orgId !== member.orgId) {
    return fail("NOT_FOUND");
  }
  return withUserTx(db, member, async (tx): Promise<Result<RuleChange>> => {
    const rule = await tx.normalizationRule.findFirst({ where: { id: parsed.data.ruleId, orgId: member.orgId }, select: { insurerId: true } });
    if (rule === null) {
      return fail("NOT_FOUND");
    }
    // Lock the insurer row: concurrent reorders of one insurer's rules serialise here.
    await tx.$queryRaw`SELECT id FROM public.insurers WHERE id = ${rule.insurerId}::uuid FOR UPDATE`;
    const siblings = await tx.normalizationRule.findMany({
      where: { orgId: member.orgId, insurerId: rule.insurerId },
      select: { id: true },
      orderBy: [{ position: "asc" }, { id: "asc" }],
    });
    const order = siblings.map((sibling) => sibling.id);
    const index = order.indexOf(parsed.data.ruleId);
    const target = index + (parsed.data.direction === "up" ? -1 : 1);
    const neighbour = order[target];
    if (neighbour === undefined) {
      return fail("CONFLICT");
    }
    order[target] = parsed.data.ruleId;
    order[index] = neighbour;
    for (const [position, id] of order.entries()) {
      await tx.normalizationRule.update({ where: { id }, data: { position: position + 1 }, select: { id: true } });
    }
    return ok(await ruleChanged(tx, member, rule.insurerId, "rules.reorder", parsed.data.ruleId));
  });
}

export async function setRuleActive(db: Db, member: MemberContext, input: unknown): Promise<Result<RuleChange>> {
  const parsed = setRuleActiveInput.safeParse(input);
  if (!parsed.success) {
    return fail("VALIDATION");
  }
  if (!isManager(member) || parsed.data.orgId !== member.orgId) {
    return fail("NOT_FOUND");
  }
  return withUserTx(db, member, async (tx): Promise<Result<RuleChange>> => {
    const rule = await tx.normalizationRule.findFirst({ where: { id: parsed.data.ruleId, orgId: member.orgId }, select: { insurerId: true, active: true } });
    if (rule === null) {
      return fail("NOT_FOUND");
    }
    if (rule.active === parsed.data.active) {
      return fail("CONFLICT");
    }
    await tx.$queryRaw`SELECT id FROM public.insurers WHERE id = ${rule.insurerId}::uuid FOR UPDATE`;
    await tx.normalizationRule.update({ where: { id: parsed.data.ruleId }, data: { active: parsed.data.active }, select: { id: true } });
    return ok(await ruleChanged(tx, member, rule.insurerId, parsed.data.active ? "rules.enable" : "rules.disable", parsed.data.ruleId));
  });
}
