import { beforeAll, describe, expect, it } from "vitest";

import { bulkAssignAdvisor } from "@/features/book/server/policies";
import { createAdjustment } from "@/features/ledger/server/adjustments";
import { closePeriod } from "@/features/ledger/server/close";
import { exportPayouts } from "@/features/ledger/server/export";
import { getPayouts } from "@/features/ledger/server/payouts";
import { getPeriodDetail, listPeriods } from "@/features/ledger/server/periods";
import { addSplit, listSplits } from "@/features/ledger/server/splits";
import type { LineKind } from "@/server/db/generated/client";
import type { Result } from "@/server/errors";

import { memberCtx } from "../support/contexts";
import { type BookInsurer, createImportWithLines, createInsurer } from "../support/matching-book";
import { qaPolicies, setupQaWorld } from "./support";

/**
 * Ledger (US-40…42, architecture §7.4/§9.2, 04-screens §9, ADR 0010):
 * the periods list and detail against the rows behind them, the close
 * (roles, versions, write-off, immutability), adjustments, splits, advisor
 * payouts and the payout CSV. Tests that close run first, in month order,
 * because only the oldest open period may close; later scenarios use later
 * months that stay open.
 */

const h = setupQaWorld();
let insurer: BookInsurer;

function unwrap<T>(result: Result<T>): T {
  if (!result.ok) {
    throw new Error(`expected ok, got ${result.code}`);
  }
  return result.value;
}

interface LineSpec {
  advisorId: string | null;
  amountMinor: bigint;
  kind?: LineKind;
}

/** An open period with one ready import; lines with an advisor are matched to them, the rest stay unmatched. */
async function month(value: string, lines: LineSpec[]): Promise<{ periodId: string; lineIds: string[]; importId: string | null }> {
  const { orgX, managerX } = h.world();
  const owner = h.owner();
  const period = await owner.period.create({ data: { orgId: orgX, month: new Date(`${value}-01T00:00:00Z`) } });
  if (lines.length === 0) {
    return { periodId: period.id, lineIds: [], importId: null };
  }
  const { importId, lineIds } = await createImportWithLines(
    owner,
    orgX,
    managerX,
    insurer,
    `${value}-01`,
    lines.map((line, index) => ({ number: `QL-${value}-${index}`, amountMinor: line.amountMinor, kind: line.kind })),
    "received",
  );
  await owner.statementImport.update({ where: { id: importId }, data: { status: "ready" } });
  for (const [index, line] of lines.entries()) {
    if (line.advisorId !== null) {
      await owner.statementLine.update({ where: { id: lineIds[index] }, data: { matchStatus: "matched", advisorId: line.advisorId } });
    }
  }
  return { periodId: period.id, lineIds, importId };
}

async function openException(importId: string, value: string, lineId: string, amounts: { delta?: bigint; expected?: bigint }): Promise<string> {
  const row = await h.owner().exception.create({
    data: {
      orgId: h.world().orgX,
      importId,
      insurerId: insurer.insurerId,
      period: new Date(`${value}-01T00:00:00Z`),
      kind: "amount_mismatch",
      groupKey: `amount_mismatch:${value}`,
      dedupeKey: `qa:${lineId}:${String(amounts.delta)}:${String(amounts.expected)}`,
      lineId,
      advisorId: h.world().advisorIdA,
      amountDeltaMinor: amounts.delta ?? null,
      expectedAmountMinor: amounts.expected ?? null,
      detail: {},
    },
  });
  return row.id;
}

async function versionOf(periodId: string): Promise<number> {
  return (await h.owner().period.findUniqueOrThrow({ where: { id: periodId }, select: { version: true } })).version;
}

beforeAll(async () => {
  const { orgX, advisorIdA, advisorIdB } = h.world();
  insurer = await createInsurer(h.owner(), orgX, "QLD");
  await h.owner().advisorSplit.createMany({
    data: [
      { orgId: orgX, advisorId: advisorIdA, splitBp: 6_000, effectiveFrom: new Date("2023-01-01") },
      { orgId: orgX, advisorId: advisorIdB, splitBp: 5_000, effectiveFrom: new Date("2023-01-01") },
    ],
  });
});

const closed: { periodId: string; lineIds: string[] } = { periodId: "", lineIds: [] };

describe("closing a period (2023-01)", () => {
  it("refuses advisors, other tenants, a stale version and open exceptions, then closes with a write-off", async () => {
    const a = h.actors();
    const w = h.world();
    const made = await month("2023-01", [
      { advisorId: w.advisorIdA, amountMinor: 100_00n },
      { advisorId: w.advisorIdA, amountMinor: -20_00n, kind: "clawback" },
      { advisorId: w.advisorIdB, amountMinor: 200_00n },
    ]);
    Object.assign(closed, made);
    const exceptionId = await openException(made.importId ?? "", "2023-01", made.lineIds[0] ?? "", { delta: -5_00n });
    const input = { orgId: w.orgX, periodId: made.periodId, expectedVersion: await versionOf(made.periodId), writeOffOpen: false };

    expect(await closePeriod(h.db(), a.advisorA, input)).toEqual({ ok: false, code: "FORBIDDEN" });
    expect(await closePeriod(h.db(), a.ownerY, input)).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await closePeriod(h.db(), a.ownerY, { ...input, orgId: w.orgY })).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await closePeriod(h.db(), a.manager, { ...input, expectedVersion: input.expectedVersion + 1 })).toEqual({ ok: false, code: "CONFLICT", fieldErrors: { expectedVersion: ["stale"] } });
    expect(await closePeriod(h.db(), a.manager, input)).toEqual({ ok: false, code: "CONFLICT", fieldErrors: { writeOffOpen: ["open_exceptions"] } });
    expect(await h.owner().payoutSnapshot.count({ where: { periodId: made.periodId } })).toBe(0);

    const preview = unwrap(await getPeriodDetail(h.db(), a.manager, made.periodId));
    expect(preview.canClose).toBe(true);
    expect(preview.period.openExceptions).toBe(1);

    expect(await closePeriod(h.db(), a.manager, { ...input, writeOffOpen: true })).toEqual({
      ok: true,
      value: { periodId: made.periodId, version: input.expectedVersion + 1, advisors: 2, writtenOff: 1 },
    });
    expect(await h.owner().exception.findUnique({ where: { id: exceptionId }, select: { status: true, resolution: true } })).toEqual({ status: "resolved", resolution: "written_off" });

    // The snapshots are exactly the preview's rows.
    const after = unwrap(await getPeriodDetail(h.db(), a.manager, made.periodId));
    expect(after.period.status).toBe("closed");
    expect(after.canClose).toBe(false);
    expect(after.advisors).toEqual(preview.advisors);
    expect(after.advisors.find((row) => row.advisorId === w.advisorIdA)).toMatchObject({ grossMinor: 100_00, clawbacksMinor: -20_00, splitBp: 6_000, shareMinor: 48_00, lineCount: 2 });
    expect(after.advisors.find((row) => row.advisorId === w.advisorIdB)).toMatchObject({ grossMinor: 200_00, splitBp: 5_000, shareMinor: 100_00, lineCount: 1 });
    expect(after.period.payoutsMinor).toBe(148_00);
    expect(await h.owner().auditEvent.count({ where: { orgId: w.orgX, action: "period.close", subjectId: made.periodId } })).toBe(1);
  });

  it("keeps the closed period immutable: no second close, no adjustment, no snapshot update or delete", async () => {
    const w = h.world();
    const m = h.actors().manager;
    expect(await closePeriod(h.db(), m, { orgId: w.orgX, periodId: closed.periodId, expectedVersion: await versionOf(closed.periodId), writeOffOpen: true })).toEqual({ ok: false, code: "PERIOD_CLOSED" });
    expect(await createAdjustment(h.db(), m, { orgId: w.orgX, periodId: closed.periodId, advisorId: w.advisorIdA, amountMinor: 1_00, reason: "Pozdě" })).toEqual({ ok: false, code: "PERIOD_CLOSED" });
    const update = await h.attempt(w.managerX, w.orgX, (tx) => tx.payoutSnapshot.updateMany({ where: { periodId: closed.periodId }, data: { advisorShareMinor: 1n } }));
    expect(update.ok).toBe(false);
    const remove = await h.attempt(w.managerX, w.orgX, (tx) => tx.payoutSnapshot.deleteMany({ where: { periodId: closed.periodId } }));
    expect(remove.ok).toBe(false);
    const lineEdit = await h.attempt(w.managerX, w.orgX, (tx) => tx.statementLine.updateMany({ where: { id: { in: closed.lineIds } }, data: { amountMinor: 1n } }));
    expect(lineEdit.ok).toBe(false);
    expect(await h.owner().payoutSnapshot.aggregate({ where: { periodId: closed.periodId }, _sum: { advisorShareMinor: true } })).toEqual({ _sum: { advisorShareMinor: 148_00n } });
  });

  it("a split added afterwards does not change the closed period's snapshot", async () => {
    const w = h.world();
    expect(await addSplit(h.db(), h.actors().manager, { orgId: w.orgX, advisorId: w.advisorIdA, splitBp: 9_000, effectiveFrom: "2023-01" })).toEqual({
      ok: false,
      code: "VALIDATION",
      fieldErrors: { effectiveFrom: ["closed_period"] },
    });
    expect(unwrap(await addSplit(h.db(), h.actors().manager, { orgId: w.orgX, advisorId: w.advisorIdA, splitBp: 7_000, effectiveFrom: "2023-02" }))).toEqual({ splitBp: 7_000, effectiveFrom: "2023-02" });
    const detail = unwrap(await getPeriodDetail(h.db(), h.actors().manager, closed.periodId));
    expect(detail.advisors.find((row) => row.advisorId === w.advisorIdA)).toMatchObject({ splitBp: 6_000, shareMinor: 48_00 });
  });
});

describe("adjustments (2023-02)", () => {
  let periodId = "";
  let snapshotA = "";

  beforeAll(async () => {
    periodId = (await month("2023-02", [{ advisorId: h.world().advisorIdB, amountMinor: 50_00n }])).periodId;
    snapshotA = (await h.owner().payoutSnapshot.findFirstOrThrow({ where: { periodId: closed.periodId, advisorId: h.world().advisorIdA }, select: { id: true } })).id;
  });

  it("validates amount, reason, advisor and snapshot reference, and refuses advisors and other tenants", async () => {
    const w = h.world();
    const a = h.actors();
    const base = { orgId: w.orgX, periodId, advisorId: w.advisorIdA, amountMinor: 12_00, reason: "Chybějící provize" };
    expect(await createAdjustment(h.db(), a.manager, { ...base, amountMinor: 0 })).toMatchObject({ ok: false, code: "VALIDATION" });
    expect(await createAdjustment(h.db(), a.manager, { ...base, amountMinor: 1.5 })).toMatchObject({ ok: false, code: "VALIDATION" });
    expect(await createAdjustment(h.db(), a.manager, { ...base, reason: "  ab  " })).toMatchObject({ ok: false, code: "VALIDATION" });
    expect(await createAdjustment(h.db(), a.manager, { ...base, reason: "x".repeat(501) })).toMatchObject({ ok: false, code: "VALIDATION" });
    expect(await createAdjustment(h.db(), a.manager, { ...base, advisorId: w.houseY })).toEqual({ ok: false, code: "VALIDATION", fieldErrors: { advisorId: ["unknown"] } });
    // A snapshot of another advisor, or of this very period's future, is not a valid reference.
    const snapshotB = (await h.owner().payoutSnapshot.findFirstOrThrow({ where: { periodId: closed.periodId, advisorId: w.advisorIdB }, select: { id: true } })).id;
    expect(await createAdjustment(h.db(), a.manager, { ...base, referencesSnapshotId: snapshotB })).toEqual({ ok: false, code: "VALIDATION", fieldErrors: { referencesSnapshotId: ["invalid"] } });
    expect(await createAdjustment(h.db(), a.manager, { ...base, referencesSnapshotId: h.seed().payoutSnapshots.y })).toEqual({ ok: false, code: "VALIDATION", fieldErrors: { referencesSnapshotId: ["invalid"] } });
    expect(await createAdjustment(h.db(), a.advisorA, base)).toEqual({ ok: false, code: "FORBIDDEN" });
    expect(await createAdjustment(h.db(), a.ownerY, base)).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await createAdjustment(h.db(), a.ownerY, { ...base, orgId: w.orgY })).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await createAdjustment(h.db(), a.manager, { ...base, periodId: h.world().periodY })).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await h.owner().adjustment.count({ where: { periodId } })).toBe(0);
  });

  it("reads back in the period's list, detail and advisor totals, and bumps the version", async () => {
    const w = h.world();
    const m = h.actors().manager;
    const before = await versionOf(periodId);
    const made = unwrap(await createAdjustment(h.db(), m, { orgId: w.orgX, periodId, advisorId: w.advisorIdA, amountMinor: 12_00, reason: "Oprava výplaty za leden", referencesSnapshotId: snapshotA }));
    unwrap(await createAdjustment(h.db(), m, { orgId: w.orgX, periodId, advisorId: w.advisorIdB, amountMinor: -3_00, reason: "Vratka" }));
    expect(made.periodVersion).toBe(before + 1);
    expect(await versionOf(periodId)).toBe(before + 2);
    const detail = unwrap(await getPeriodDetail(h.db(), m, periodId));
    expect(detail.period).toMatchObject({ adjustmentCount: 2, adjustmentsMinor: 9_00 });
    expect(detail.adjustments.map((row) => [row.amountMinor, row.referencesMonth]).toSorted()).toEqual([
      [-3_00, null],
      [12_00, "2023-01"],
    ]);
    // Advisor A has no lines this month: the row exists for the adjustment alone.
    expect(detail.advisors.find((row) => row.advisorId === w.advisorIdA)).toMatchObject({ grossMinor: 0, adjustmentsMinor: 12_00, shareMinor: 12_00, lineCount: 0 });
    expect(detail.advisors.find((row) => row.advisorId === w.advisorIdB)).toMatchObject({ grossMinor: 50_00, adjustmentsMinor: -3_00, shareMinor: 22_00 });
    const listed = unwrap(await listPeriods(h.db(), m)).find((row) => row.id === periodId);
    expect(listed).toMatchObject({ adjustmentCount: 2, adjustmentsMinor: 9_00 });
    // Closing writes a snapshot for the adjustment-only advisor too.
    unwrap(await closePeriod(h.db(), m, { orgId: w.orgX, periodId, expectedVersion: await versionOf(periodId), writeOffOpen: false }));
    expect(await h.owner().payoutSnapshot.findFirst({ where: { periodId, advisorId: w.advisorIdA }, select: { advisorShareMinor: true, lineCount: true } })).toEqual({ advisorShareMinor: 12_00n, lineCount: 0 });
  });
});

describe("periods list and detail (open months)", () => {
  let may = "";

  beforeAll(async () => {
    const w = h.world();
    const made = await month("2025-05", [
      { advisorId: w.advisorIdA, amountMinor: 100_00n },
      { advisorId: w.advisorIdA, amountMinor: -20_00n, kind: "clawback" },
      { advisorId: w.advisorIdB, amountMinor: 50_00n },
      { advisorId: null, amountMinor: 70_00n },
    ]);
    may = made.periodId;
    await openException(made.importId ?? "", "2025-05", made.lineIds[3] ?? "", { delta: 10_00n });
    await openException(made.importId ?? "", "2025-05", made.lineIds[0] ?? "", { expected: -30_00n });
    const resolved = await openException(made.importId ?? "", "2025-05", made.lineIds[2] ?? "", { delta: 99_00n });
    await h.owner().exception.update({ where: { id: resolved }, data: { status: "resolved", resolution: "not_an_issue" } });
  });

  it("shows counts and sums equal to the rows behind them", async () => {
    const w = h.world();
    const row = unwrap(await listPeriods(h.db(), h.actors().manager)).find((entry) => entry.id === may);
    const owner = h.owner();
    const monthDate = new Date("2025-05-01T00:00:00Z");
    const [lines, matched, open, activeInsurers] = await Promise.all([
      owner.statementLine.count({ where: { orgId: w.orgX, period: monthDate } }),
      owner.statementLine.count({ where: { orgId: w.orgX, period: monthDate, matchStatus: "matched" } }),
      owner.exception.count({ where: { orgId: w.orgX, period: monthDate, status: "open" } }),
      owner.insurer.count({ where: { orgId: w.orgX, active: true } }),
    ]);
    expect(row).toMatchObject({
      month: "2025-05",
      status: "open",
      lineCount: lines,
      matchedCount: matched,
      openExceptions: open,
      openExceptionsMinor: 40_00,
      commissionMinor: 220_00,
      clawbacksMinor: -20_00,
      statementsReceived: 1,
      statementsExpected: activeInsurers,
      payoutsMinor: null,
      closedByName: null,
    });
    expect([lines, matched, open]).toEqual([4, 3, 2]);
  });

  it("lists months newest first, managers only, own organisation only", async () => {
    const rows = unwrap(await listPeriods(h.db(), h.actors().manager));
    const months = rows.map((row) => row.month);
    expect(months).toEqual(months.toSorted().toReversed());
    expect(months).toEqual(expect.arrayContaining(["2026-11", "2025-05", "2023-02", "2023-01"]));
    expect(rows.find((row) => row.month === "2023-01")).toMatchObject({ status: "closed", payoutsMinor: 148_00, closedByName: "Test manager-x" });
    expect(await listPeriods(h.db(), h.actors().advisorA)).toEqual({ ok: false, code: "FORBIDDEN" });
    const ofY = unwrap(await listPeriods(h.db(), h.actors().ownerY));
    expect(ofY.map((row) => row.id)).toEqual([h.world().periodY]);
  });

  it("the live preview's advisor shares add up from the matched lines, and the detail is NOT_FOUND across tenants", async () => {
    const w = h.world();
    const detail = unwrap(await getPeriodDetail(h.db(), h.actors().manager, may));
    expect(detail.advisors.map((row) => [row.advisorId, row.grossMinor, row.clawbacksMinor, row.shareMinor, row.lineCount])).toEqual(
      expect.arrayContaining([
        // Split of A: 70 % since 2023-02 (added in the closing scenario).
        [w.advisorIdA, 100_00, -20_00, 56_00, 2],
        [w.advisorIdB, 50_00, 0, 25_00, 1],
      ]),
    );
    expect(detail.canClose).toBe(true);
    expect(await getPeriodDetail(h.db(), h.actors().advisorA, may)).toEqual({ ok: false, code: "FORBIDDEN" });
    expect(await getPeriodDetail(h.db(), h.actors().ownerY, may)).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await getPeriodDetail(h.db(), h.actors().manager, w.periodY)).toEqual({ ok: false, code: "NOT_FOUND" });
  });
});

describe("advisor splits list", () => {
  it("lists advisors with their history newest first and the split in force on a given day", async () => {
    const w = h.world();
    const splits = unwrap(await listSplits(h.db(), h.actors().manager, new Date("2023-02-15T12:00:00Z")));
    const a = splits.advisors.find((row) => row.advisorId === w.advisorIdA);
    const history = a?.history.map((split) => split.effectiveFrom) ?? [];
    expect(history).toEqual(history.toSorted().toReversed());
    expect(a?.current).toEqual({ splitBp: 7_000, effectiveFrom: "2023-02" });
    expect(splits.earliestMonth).toBe("2023-03");
    expect(splits.advisors.some((row) => row.advisorId === w.houseX)).toBe(false);
    expect(unwrap(await listSplits(h.db(), h.actors().manager, new Date("2022-06-01T00:00:00Z"))).advisors.find((row) => row.advisorId === w.advisorIdB)?.current).toBeNull();
    const ofY = unwrap(await listSplits(h.db(), h.actors().ownerY));
    expect(ofY.advisors.some((row) => row.advisorId === w.advisorIdA)).toBe(false);
  });

  it("refuses another tenant's advisor, the house book, a duplicate month and out-of-range values", async () => {
    const w = h.world();
    const m = h.actors().manager;
    const base = { orgId: w.orgX, advisorId: w.advisorIdB, splitBp: 5_500, effectiveFrom: "2029-01" };
    expect(await addSplit(h.db(), m, { ...base, advisorId: w.houseY })).toEqual({ ok: false, code: "VALIDATION", fieldErrors: { advisorId: ["unknown"] } });
    expect(await addSplit(h.db(), m, { ...base, splitBp: -1 })).toMatchObject({ ok: false, code: "VALIDATION" });
    expect(await addSplit(h.db(), m, { ...base, effectiveFrom: "2029-13" })).toMatchObject({ ok: false, code: "VALIDATION" });
    expect(unwrap(await addSplit(h.db(), m, base))).toEqual({ splitBp: 5_500, effectiveFrom: "2029-01" });
    expect(await addSplit(h.db(), m, { ...base, splitBp: 4_000 })).toEqual({ ok: false, code: "CONFLICT" });
    expect(await addSplit(h.db(), h.actors().advisorB, { ...base, effectiveFrom: "2029-02" })).toEqual({ ok: false, code: "FORBIDDEN" });
  });
});

describe("advisor payouts", () => {
  it("an advisor's month detail: lines per insurer add up to gross plus clawbacks, and equal the snapshot", async () => {
    const w = h.world();
    const own = unwrap(await getPayouts(h.db(), h.actors().advisorA, { month: "2023-01" }));
    const snapshot = await h.owner().payoutSnapshot.findFirstOrThrow({ where: { periodId: closed.periodId, advisorId: w.advisorIdA } });
    const lines = own.selected?.insurers.flatMap((group) => group.lines) ?? [];
    expect(own.selected).toMatchObject({ closed: true, shareMinor: Number(snapshot.advisorShareMinor), lineCount: snapshot.lineCount });
    expect(lines).toHaveLength(snapshot.lineCount);
    expect(lines.reduce((sum, line) => sum + line.amountMinor, 0)).toBe(Number(snapshot.grossCommissionMinor + snapshot.clawbacksMinor));
    for (const group of own.selected?.insurers ?? []) {
      expect(group.totalMinor).toBe(group.lines.reduce((sum, line) => sum + line.amountMinor, 0));
    }
    // Open months first (estimates), then closed months newest first.
    const firstClosed = own.months.findIndex((entry) => entry.closed);
    expect(own.months.slice(firstClosed).every((entry) => entry.closed)).toBe(true);
    const closedMonths = own.months.filter((entry) => entry.closed).map((entry) => entry.month);
    expect(closedMonths).toEqual(closedMonths.toSorted().toReversed());
    expect(closedMonths).toEqual(expect.arrayContaining(["2023-02", "2023-01"]));
  });

  it("an advisor never sees a colleague's payouts; another tenant and an advisor without identity get NOT_FOUND", async () => {
    const w = h.world();
    const asB = unwrap(await getPayouts(h.db(), h.actors().advisorB, { advisor: w.advisorIdA, month: "2023-01" }));
    expect(asB.advisorId).toBe(w.advisorIdB);
    expect(asB.selected?.insurers.flatMap((group) => group.lines).every((line) => closed.lineIds.includes(line.id))).toBe(true);
    expect(asB.selected?.shareMinor).toBe(100_00);
    expect(await getPayouts(h.db(), h.actors().ownerY, { advisor: w.advisorIdA })).toEqual({ ok: false, code: "NOT_FOUND" });
    const noIdentity = memberCtx(w.advisorX, w.orgX, "advisor", { advisorId: null });
    expect(await getPayouts(h.db(), noIdentity, {})).toEqual({ ok: false, code: "NOT_FOUND" });
    const managed = unwrap(await getPayouts(h.db(), h.actors().manager, { advisor: w.advisorIdA, month: "2023-01" }));
    expect(managed.selected?.shareMinor).toBe(48_00);
    expect(managed.advisorOptions?.map((option) => option.id)).toEqual(expect.arrayContaining([w.advisorIdA, w.advisorIdB]));
  });

  it("QA-30: an advisor's payouts open when a matched line's policy belongs to a colleague's client", async () => {
    const w = h.world();
    // A policy of advisor A (client of A) is reassigned to advisor B in bulk; the client stays A's.
    const [policyId = ""] = await qaPolicies(h.owner(), w.orgX, insurer.insurerId, [{ advisorId: w.advisorIdA }]);
    unwrap(await bulkAssignAdvisor(h.db(), h.actors().manager, { policyIds: [policyId], advisorId: w.advisorIdB }));
    // The next statement's line matches the policy and carries its advisor (B), as matching does.
    const made = await month("2025-07", [{ advisorId: w.advisorIdB, amountMinor: 80_00n }]);
    await h.owner().statementLine.update({ where: { id: made.lineIds[0] }, data: { policyId } });
    const outcome = await getPayouts(h.db(), h.actors().advisorB, { month: "2025-07" }).catch((error: unknown) => ({ thrown: String(error).slice(0, 120) }));
    expect(outcome).toMatchObject({ ok: true });
  });
});

describe("payout export", () => {
  it("one CSV row per snapshot with the snapshot's numbers, negative amounts unprefixed, audited", async () => {
    const w = h.world();
    const csv = unwrap(await exportPayouts(h.db(), h.actors().manager, { orgId: w.orgX, periodId: closed.periodId }));
    const snapshots = await h.owner().payoutSnapshot.count({ where: { periodId: closed.periodId } });
    expect(csv.rows).toBe(snapshots);
    expect(csv.body.trimEnd().split("\r\n")).toHaveLength(snapshots + 1);
    expect(csv.body).toContain('"Advisor A";"2023-01";"60,00";"100,00";"-20,00";"0,00";"48,00";"2"');
    expect(csv.body).toContain('"Advisor B";"2023-01";"50,00";"200,00";"0,00";"0,00";"100,00";"1"');
    expect(await h.owner().auditEvent.count({ where: { orgId: w.orgX, action: "payouts.export", subjectId: closed.periodId } })).toBe(1);
    expect(await exportPayouts(h.db(), h.actors().advisorA, { orgId: w.orgX, periodId: closed.periodId })).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await exportPayouts(h.db(), h.actors().ownerY, { orgId: w.orgY, periodId: closed.periodId })).toEqual({ ok: false, code: "NOT_FOUND" });
  });
});
