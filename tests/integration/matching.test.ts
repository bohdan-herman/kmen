import { randomUUID } from "node:crypto";

import { beforeAll, describe, expect, it } from "vitest";

import { matchReasonSchema } from "@/features/matching/schemas";
import { getImportView } from "@/features/matching/server/import-view";
import { runMatchImportJob, runRematchInsurerJob } from "@/features/matching/server/jobs";
import { matchImport } from "@/features/matching/server/match-import";
import { JOB_TX_LIMITS, withUserTx } from "@/server/db/tx";
import { consumeBatch, PermanentJobError, type QueueMessage } from "@/server/jobs/consumer";
import type { JobEnv } from "@/server/jobs/env";
import { enqueueJob } from "@/server/jobs/runs";
import { commissionMinor, instalmentMinor } from "@/shared/commission";

import { memberCtx } from "../support/contexts";
import { setupIsolationWorld } from "../support/isolation";
import { type BookInsurer, createAgreement, createImportWithLines, createInsurer, createPolicy } from "../support/matching-book";

/**
 * The matching run (ADR 0009) against real Postgres, as a manager through
 * RLS: every exception kind, the explanations, idempotent re-runs, rule
 * suggestions and the re-match after a rule change, and the job wrapper.
 */
const h = setupIsolationWorld();
const MONTH = "2026-11-01";
const PREVIOUS = "2026-10-01";

function manager() {
  return memberCtx(h.world().managerX, h.world().orgX, "manager");
}

function match(importId: string) {
  return withUserTx(h.db(), manager(), (tx) => matchImport(tx, h.world().orgX, importId, () => Promise.resolve()), JOB_TX_LIMITS);
}

async function openExceptions(importId: string) {
  return h.owner().exception.findMany({ where: { importId, status: "open" }, orderBy: [{ kind: "asc" }, { dedupeKey: "asc" }] });
}

let insurer: BookInsurer;
const policy: Record<string, string> = {};
/** Monthly household premium 12 000 Kč → instalment 1 000 Kč; renewal 10 %, first year 20 %. */
const PREMIUM = 1_200_000n;
const INSTALMENT = instalmentMinor(PREMIUM, "monthly");
const RENEWAL = commissionMinor(INSTALMENT, 1_000);
const FIRST_YEAR = commissionMinor(INSTALMENT, 2_000);

beforeAll(async () => {
  const owner = h.owner();
  const orgId = h.world().orgX;
  const advisorId = h.world().advisorIdA;
  insurer = await createInsurer(owner, orgId, "MAT", [{ op: "remove_chars", arg: "/" }]);
  await createAgreement(owner, orgId, insurer.insurerId, { productLine: "household", effectiveFrom: "2020-01-01", firstYearRateBp: 2_000, renewalRateBp: 1_000 });
  await createAgreement(owner, orgId, insurer.insurerId, {
    productLine: "life",
    effectiveFrom: "2020-01-01",
    firstYearRateBp: 300,
    renewalRateBp: 300,
    acquisitionBp: 9_000,
    clawbackMethod: "zdpz_50_pro_rata",
  });
  const add = async (name: string, number: string, extra: Partial<Parameters<typeof createPolicy>[3]> = {}) => {
    policy[name] = await createPolicy(owner, orgId, insurer, {
      number,
      clientName: `Klient ${name} Testovací`,
      advisorId,
      start: "2024-01-01",
      premiumAnnualMinor: PREMIUM,
      ...extra,
    });
  };
  await add("renewal", "T1000001");
  await add("firstYear", "T1000002", { start: "2026-06-01" });
  await add("activeClawback", "T1000003");
  await add("lifeEnded", "T1000004", { productLine: "life", start: "2025-11-01", end: "2026-10-31", frequency: "annual", premiumAnnualMinor: 2_400_000n });
  await add("missing", "T1000005", { frequency: "quarterly", start: "2026-05-01" });
  await add("notDue", "T1000006", { frequency: "quarterly", start: "2026-06-01" });
  await add("fuzzy", "T1000007", { clientName: "Řezníčková Žofie" });
  for (let index = 0; index < 12; index += 1) {
    await add(`lp${index}`, `T20000${String(index).padStart(2, "0")}`);
  }
});

describe("matchImport", () => {
  it("matches by key, explains every line and raises each kind of exception once", async () => {
    const { importId, lineIds } = await createImportWithLines(h.owner(), h.world().orgX, h.world().managerX, insurer, MONTH, [
      { number: "T100/0001", amountMinor: RENEWAL, premiumBaseMinor: INSTALMENT },
      { number: "T1000002", amountMinor: RENEWAL, premiumBaseMinor: INSTALMENT },
      { number: "T1000003", amountMinor: -RENEWAL },
      { number: "T1000004", amountMinor: -commissionMinor(2_400_000n, 9_000) * 48n / 60n, kind: "clawback" },
      { number: "X9999999", amountMinor: 5_000n, clientName: "Nikdo Neznámý" },
      { number: "T1000070", amountMinor: RENEWAL, clientName: "Řezníčková Žofie", premiumBaseMinor: INSTALMENT },
      ...Array.from({ length: 12 }, (_, index) => ({ number: `LP-T20000${String(index).padStart(2, "0")}`, amountMinor: RENEWAL, premiumBaseMinor: INSTALMENT })),
    ]);

    const summary = await match(importId);

    expect(summary).toMatchObject({ totalLines: 18, matched: 4 });
    const lines = await h.owner().statementLine.findMany({ where: { importId }, orderBy: { lineNo: "asc" } });
    const [renewal, firstYear] = lines;
    expect(renewal).toMatchObject({ matchStatus: "matched", matchMethod: "normalized", policyId: policy.renewal, expectedAmountMinor: RENEWAL });
    const reason = matchReasonSchema.parse(renewal?.matchReason);
    expect(reason).toMatchObject({ step: "key", raw: "T100/0001", key: "T1000001", rules: [{ op: "remove_chars", arg: "/" }] });
    expect(reason.step === "key" ? reason.expected : null).toMatchObject({ basis: "renewal", rateBp: 1_000, baseMinor: Number(INSTALMENT) });
    expect(firstYear).toMatchObject({ matchStatus: "matched", expectedAmountMinor: FIRST_YEAR });

    const exceptions = await openExceptions(importId);
    const byKind = (kind: string) => exceptions.filter((exception) => exception.kind === kind);
    expect(byKind("amount_mismatch")).toEqual([
      expect.objectContaining({ lineId: lineIds[1], policyId: policy.firstYear, expectedAmountMinor: FIRST_YEAR, actualAmountMinor: RENEWAL, amountDeltaMinor: RENEWAL - FIRST_YEAR, groupKey: "amount_mismatch" }),
    ]);
    expect(byKind("unexpected_clawback")).toEqual([expect.objectContaining({ lineId: lineIds[2], policyId: policy.activeClawback, detail: expect.objectContaining({ verdict: "policy_active" }) })]);
    expect(byKind("suggested_match")).toEqual([expect.objectContaining({ lineId: lineIds[5], policyId: policy.fuzzy, groupKey: "suggested_match" })]);
    const ruleGroup = byKind("unknown_policy").filter((exception) => exception.groupKey.startsWith("unknown_policy:rule:"));
    expect(ruleGroup).toHaveLength(12);
    expect(new Set(ruleGroup.map((exception) => exception.groupKey))).toEqual(new Set([`unknown_policy:rule:${insurer.insurerId}:strip_prefix:LP-`]));
    expect(ruleGroup[0]?.detail).toMatchObject({ step: "rule_suggestion", suggestedRules: [{ op: "strip_prefix", arg: "LP-" }], suggestionLineCount: 12 });
    expect(byKind("unknown_policy").filter((exception) => exception.groupKey === "unknown_policy:not_in_book")).toEqual([
      expect.objectContaining({ lineId: lineIds[4], policyId: null }),
    ]);
    // The ended life policy's clawback matches the CZ-ZDPZ-50 pro-rata amount: no exception.
    expect(exceptions.some((exception) => exception.lineId === lineIds[3])).toBe(false);
    expect(lines[3]?.matchReason).toMatchObject({ clawback: { verdict: "ok", method: "zdpz_50_pro_rata", capMonths: 60, monthsInForce: 12, legalRuleCode: "CZ-ZDPZ-50" } });

    // Due and unpaid: the quarterly policy (started in May → due in November); not the one due in December,
    // and not the policies a pending suggestion already accounts for.
    const missing = byKind("missing_payment");
    expect(missing.map((exception) => exception.policyId)).toContain(policy.missing);
    expect(missing.map((exception) => exception.policyId)).not.toContain(policy.notDue);
    expect(missing.map((exception) => exception.policyId)).not.toContain(policy.fuzzy);
    expect(missing.map((exception) => exception.policyId)).not.toContain(policy.lp0);
    expect(missing.find((exception) => exception.policyId === policy.missing)).toMatchObject({
      dedupeKey: `missing_payment:${policy.missing}:2026-11`,
      expectedAmountMinor: commissionMinor(instalmentMinor(PREMIUM, "quarterly"), 2_000),
    });

    const stored = await h.owner().statementImport.findUniqueOrThrow({ where: { id: importId } });
    expect(stored).toMatchObject({ status: "ready", matchedCount: 4, exceptionCount: exceptions.length });
    expect(summary.exceptions).toBe(exceptions.length);
  });

  it("gives the same result when run again, keeps resolved exceptions and manual matches", async () => {
    const { importId, lineIds } = await createImportWithLines(h.owner(), h.world().orgX, h.world().managerX, insurer, MONTH, [
      { number: "T1000002", amountMinor: RENEWAL, premiumBaseMinor: INSTALMENT, lineDate: "2026-11-02" },
      { number: "Y0000001", amountMinor: 1_000n },
    ]);
    await match(importId);
    const first = await openExceptions(importId);
    const mismatch = first.find((exception) => exception.kind === "amount_mismatch");
    await h.owner().exception.update({ where: { id: mismatch?.id ?? "" }, data: { status: "resolved", resolution: "written_off", resolvedAt: new Date() } });
    await h.owner().statementLine.update({ where: { id: lineIds[1] ?? "" }, data: { matchStatus: "matched", matchMethod: "manual", policyId: policy.renewal } });
    await h.owner().exception.deleteMany({ where: { lineId: lineIds[1] ?? "" } });

    await match(importId);
    await match(importId);

    const again = await openExceptions(importId);
    expect(again.filter((exception) => exception.kind === "amount_mismatch")).toEqual([]);
    expect(await h.owner().exception.count({ where: { importId, kind: "amount_mismatch" } })).toBe(1);
    expect(await h.owner().statementLine.findUnique({ where: { id: lineIds[1] ?? "" } })).toMatchObject({ matchMethod: "manual", policyId: policy.renewal });
    expect(again.map((exception) => exception.dedupeKey).sort()).toEqual(
      first.filter((exception) => exception.kind !== "amount_mismatch" && exception.lineId !== lineIds[1]).map((exception) => exception.dedupeKey).sort(),
    );
  });

  it("flags lines an earlier import already delivered as duplicates and ignores them", async () => {
    const lines = [{ number: "T1000001", amountMinor: RENEWAL, premiumBaseMinor: INSTALMENT, lineDate: "2026-10-15" }];
    const earlier = await createImportWithLines(h.owner(), h.world().orgX, h.world().managerX, insurer, PREVIOUS, lines);
    await match(earlier.importId);
    const resent = await createImportWithLines(h.owner(), h.world().orgX, h.world().managerX, insurer, MONTH, lines);
    await match(resent.importId);

    expect(await h.owner().statementLine.findUnique({ where: { id: resent.lineIds[0] ?? "" } })).toMatchObject({ matchStatus: "ignored", policyId: null });
    const duplicate = (await openExceptions(resent.importId)).find((exception) => exception.kind === "duplicate_line");
    expect(duplicate).toMatchObject({ groupKey: "duplicate_line", detail: expect.objectContaining({ duplicateOfImportId: earlier.importId, duplicateOfPeriod: "2026-10" }) });
  });

  it("re-matches the insurer's ready imports after a rule change and clears what the rule fixed", async () => {
    const rematchInsurer = await createInsurer(h.owner(), h.world().orgX, "RMT");
    await createAgreement(h.owner(), h.world().orgX, rematchInsurer.insurerId, { productLine: "household", effectiveFrom: "2020-01-01", firstYearRateBp: 2_000, renewalRateBp: 1_000 });
    for (let index = 0; index < 10; index += 1) {
      await createPolicy(h.owner(), h.world().orgX, rematchInsurer, { number: `R30000${index}`, clientName: `Rematch ${index}`, advisorId: h.world().advisorIdA, start: "2024-01-01", premiumAnnualMinor: PREMIUM });
    }
    const { importId } = await createImportWithLines(
      h.owner(),
      h.world().orgX,
      h.world().managerX,
      rematchInsurer,
      MONTH,
      Array.from({ length: 10 }, (_, index) => ({ number: `LP-R30000${index}`, amountMinor: RENEWAL, premiumBaseMinor: INSTALMENT })),
    );
    await match(importId);
    expect(await h.owner().exception.count({ where: { importId, status: "open", kind: "unknown_policy" } })).toBe(10);

    await h.owner().normalizationRule.create({
      data: { orgId: h.world().orgX, insurerId: rematchInsurer.insurerId, position: 1, op: "strip_prefix", arg: "LP-", createdById: h.world().managerX },
    });
    const updated = await h.owner().insurer.update({ where: { id: rematchInsurer.insurerId }, data: { rulesVersion: { increment: 1 } } });
    const progress: unknown[] = [];
    await runRematchInsurerJob({
      jobId: randomUUID(),
      type: "rematch_insurer",
      payload: { insurerId: rematchInsurer.insurerId, rulesVersion: updated.rulesVersion },
      ctx: manager(),
      db: h.db(),
      env: {} as JobEnv,
      progress: (value) => Promise.resolve(void progress.push(value)),
    });

    expect(await h.owner().exception.count({ where: { importId, status: "open" } })).toBe(0);
    expect(await h.owner().statementImport.findUniqueOrThrow({ where: { id: importId } })).toMatchObject({ matchedCount: 10, rulesVersion: updated.rulesVersion });
    const line = await h.owner().statementLine.findFirstOrThrow({ where: { importId } });
    expect(line.policyKey.startsWith("R30000")).toBe(true);
    expect(progress.length).toBeGreaterThan(0);
  });

  it("refuses another organisation's import, and an advisor cannot run matching", async () => {
    const foreign = h.seed().imports.y;
    await expect(match(foreign)).rejects.toBeInstanceOf(PermanentJobError);
    const { importId } = await createImportWithLines(h.owner(), h.world().orgX, h.world().managerX, insurer, MONTH, [{ number: "T1000001", amountMinor: RENEWAL }]);
    const advisor = memberCtx(h.world().advisorX, h.world().orgX, "advisor");
    await expect(withUserTx(h.db(), advisor, (tx) => matchImport(tx, h.world().orgX, importId, () => Promise.resolve()))).rejects.toThrow();
    expect(await h.owner().statementImport.findUniqueOrThrow({ where: { id: importId } })).toMatchObject({ status: "matching", matchedCount: 0 });
  });
});

describe("match_import job", () => {
  it("runs through the queue consumer as its actor, reports progress and finishes the job", async () => {
    const { importId } = await createImportWithLines(h.owner(), h.world().orgX, h.world().managerX, insurer, MONTH, [
      { number: "T1000001", amountMinor: RENEWAL, premiumBaseMinor: INSTALMENT, lineDate: "2026-11-03" },
    ]);
    const job = await withUserTx(h.db(), manager(), (tx) =>
      enqueueJob(tx, manager(), { type: "match_import", idempotencyKey: `match:${importId}:1`, payload: { importId }, subjectId: importId }),
    );
    const message = job.message;
    expect(message).not.toBeNull();
    let acked = 0;
    const delivered: QueueMessage = { body: message, attempts: 1, ack: () => void (acked += 1), retry: () => undefined };
    await consumeBatch({ queue: "kmen-jobs", messages: [delivered] }, { db: h.db(), env: {} as JobEnv, handlers: { match_import: runMatchImportJob } });

    expect(acked).toBe(1);
    expect(await h.owner().jobRun.findUniqueOrThrow({ where: { id: job.jobId } })).toMatchObject({
      status: "succeeded",
      attempts: 1,
      progress: { step: 8, of: 8, done: 1, total: 1 },
    });
    expect((await h.owner().statementImport.findUniqueOrThrow({ where: { id: importId } })).status).toBe("ready");

    // A redelivery of the same message is a no-op.
    await consumeBatch({ queue: "kmen-jobs", messages: [{ ...delivered, ack: () => void (acked += 1) }] }, { db: h.db(), env: {} as JobEnv, handlers: { match_import: runMatchImportJob } });
    expect((await h.owner().jobRun.findUniqueOrThrow({ where: { id: job.jobId } })).attempts).toBe(1);
  });

  it("marks the job dead when its import no longer exists", async () => {
    const importId = randomUUID();
    const job = await withUserTx(h.db(), manager(), (tx) =>
      enqueueJob(tx, manager(), { type: "match_import", idempotencyKey: `match:${importId}:1`, payload: { importId }, subjectId: importId }),
    );
    await consumeBatch(
      { queue: "kmen-jobs", messages: [{ body: job.message, attempts: 1, ack: () => undefined, retry: () => undefined }] },
      { db: h.db(), env: {} as JobEnv, handlers: { match_import: runMatchImportJob } },
    );
    expect(await h.owner().jobRun.findUniqueOrThrow({ where: { id: job.jobId } })).toMatchObject({ status: "dead", lastError: "import_not_found" });
  });
});

describe("import view (04-screens §5)", () => {
  it("shows the facts, pages the lines by number and explains the selected line; advisors and other tenants get nothing", async () => {
    const { importId, lineIds } = await createImportWithLines(
      h.owner(),
      h.world().orgX,
      h.world().managerX,
      insurer,
      MONTH,
      Array.from({ length: 105 }, (_, index) => ({ number: `V${String(index).padStart(6, "0")}`, amountMinor: 1_000n, lineDate: "2026-11-20" })),
    );
    await match(importId);

    const first = await getImportView(h.db(), manager(), importId, { line: lineIds[0] });
    if (!first.ok) throw new Error(first.code);
    expect(first.value.facts).toMatchObject({ status: "ready", totalLines: 105, byStatus: { matched: 0, unmatched: 105 }, openExceptionsByKind: { unknown_policy: 105 } });
    expect(first.value.lines).toHaveLength(100);
    expect(first.value.nextAfter).toBe(100);
    expect(first.value.lines[0]).toMatchObject({ lineNo: 1, exceptionKind: "unknown_policy", matchStatus: "unmatched" });
    expect(first.value.selected).toMatchObject({ lineId: lineIds[0], raw: { Smlouva: "V000000" }, reason: { step: "unknown", raw: "V000000" } });

    const second = await getImportView(h.db(), manager(), importId, { after: 100 });
    if (!second.ok) throw new Error(second.code);
    expect(second.value.lines.map((line) => line.lineNo)).toEqual([101, 102, 103, 104, 105]);
    expect(second.value.nextAfter).toBeNull();

    expect(await getImportView(h.db(), memberCtx(h.world().advisorX, h.world().orgX, "advisor"), importId, {})).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await getImportView(h.db(), memberCtx(h.world().ownerY, h.world().orgY, "owner"), importId, {})).toEqual({ ok: false, code: "NOT_FOUND" });
    const forged = memberCtx(h.world().managerX, h.world().orgY, "manager");
    expect(await getImportView(h.db(), forged, h.seed().imports.y, {})).toEqual({ ok: false, code: "NOT_FOUND" });
  });
});
