import fc from "fast-check";
import { beforeAll, describe, expect, it } from "vitest";

import { advisorShareMinor } from "@/features/ledger/payout";
import { createAdjustment } from "@/features/ledger/server/adjustments";
import { closePeriod } from "@/features/ledger/server/close";
import { exportPayouts } from "@/features/ledger/server/export";
import { getPayouts } from "@/features/ledger/server/payouts";
import { getPeriodDetail, listPeriods } from "@/features/ledger/server/periods";
import { addSplit, listSplits } from "@/features/ledger/server/splits";
import type { LineKind } from "@/server/db/generated/client";

import { memberCtx } from "../support/contexts";
import { sqlStateOf } from "../support/errors";
import { setupIsolationWorld } from "../support/isolation";
import { type BookInsurer, createImportWithLines, createInsurer } from "../support/matching-book";

/**
 * The ledger against real Postgres through RLS (US-40…42, ADR 0010,
 * T-DB-07, T-R-01, T-OUT-02): closing into snapshots that recompute from
 * the lines and adjustments, write-off, version conflicts under a
 * concurrent adjustment, the close order, the frozen period, effective-dated
 * splits, the advisors' payouts view and the payout CSV. Each scenario has
 * months of its own (2024–2025), all before the fixture's period.
 */
const h = setupIsolationWorld();

const manager = () => memberCtx(h.world().managerX, h.world().orgX, "manager");
const advisorA = () => memberCtx(h.world().advisorX, h.world().orgX, "advisor", { advisorId: h.world().advisorIdA });
const advisorB = () => memberCtx(h.world().advisorBX, h.world().orgX, "advisor", { advisorId: h.world().advisorIdB });
const strangerY = () => memberCtx(h.world().ownerY, h.world().orgY, "owner");

let insurer: BookInsurer;
/** An advisor whose name is a spreadsheet formula (T-OUT-02). */
let formulaAdvisor: string;

interface LineSpec {
  advisorId: string | null;
  amountMinor: bigint;
  kind?: LineKind;
}

/** An open period of `month` with one ready import whose lines are matched to the given advisors (owner access: fixtures only). */
async function ledgerMonth(month: string, lines: LineSpec[]): Promise<{ periodId: string; lineIds: string[] }> {
  const { orgX, managerX } = h.world();
  const owner = h.owner();
  const period = await owner.period.create({ data: { orgId: orgX, month: new Date(`${month}-01T00:00:00Z`) } });
  if (lines.length === 0) {
    return { periodId: period.id, lineIds: [] };
  }
  const { importId, lineIds } = await createImportWithLines(
    owner,
    orgX,
    managerX,
    insurer,
    `${month}-01`,
    lines.map((line, index) => ({ number: `LED-${month}-${index}`, amountMinor: line.amountMinor, kind: line.kind })),
    "received",
  );
  await owner.statementImport.update({ where: { id: importId }, data: { status: "ready" } });
  for (const [index, line] of lines.entries()) {
    if (line.advisorId !== null) {
      await owner.statementLine.update({ where: { id: lineIds[index] }, data: { matchStatus: "matched", advisorId: line.advisorId } });
    }
  }
  return { periodId: period.id, lineIds };
}

async function versionOf(periodId: string): Promise<number> {
  return (await h.owner().period.findUniqueOrThrow({ where: { id: periodId }, select: { version: true } })).version;
}

async function close(periodId: string, writeOffOpen = false) {
  return closePeriod(h.db(), manager(), { orgId: h.world().orgX, periodId, expectedVersion: await versionOf(periodId), writeOffOpen });
}

beforeAll(async () => {
  const { orgX, advisorIdA, advisorIdB } = h.world();
  const owner = h.owner();
  insurer = await createInsurer(owner, orgX, "LED");
  // The fixture's splits start in 2026; these scenarios run in 2024–2025.
  await owner.advisorSplit.createMany({
    data: [
      { orgId: orgX, advisorId: advisorIdA, splitBp: 6_000, effectiveFrom: new Date("2024-01-01") },
      { orgId: orgX, advisorId: advisorIdB, splitBp: 5_500, effectiveFrom: new Date("2024-01-01") },
    ],
  });
  formulaAdvisor = (await owner.advisor.create({ data: { orgId: orgX, displayName: "=HYPERLINK(\"http://example.com\")" } })).id;
  await owner.advisorSplit.create({ data: { orgId: orgX, advisorId: formulaAdvisor, splitBp: 5_000, effectiveFrom: new Date("2024-01-01") } });
});

describe("closing a period", () => {
  it("writes snapshots from matched lines, adjustments and the split in force, and freezes the period", async () => {
    const { orgX, advisorIdA, advisorIdB, houseX, managerX } = h.world();
    const { periodId, lineIds } = await ledgerMonth("2025-03", [
      { advisorId: advisorIdA, amountMinor: 100_00n },
      { advisorId: advisorIdA, amountMinor: -30_00n, kind: "clawback" },
      { advisorId: advisorIdB, amountMinor: 333_33n, kind: "acquisition" },
      { advisorId: houseX, amountMinor: 50_00n },
      { advisorId: formulaAdvisor, amountMinor: 10_00n },
      { advisorId: null, amountMinor: 999_00n },
    ]);
    const adjusted = await createAdjustment(h.db(), manager(), { orgId: orgX, periodId, advisorId: advisorIdA, amountMinor: 15_00, reason: "Oprava výplaty" });
    expect(adjusted).toMatchObject({ ok: true, value: { periodVersion: 2 } });

    const preview = await getPeriodDetail(h.db(), manager(), periodId);
    if (!preview.ok) throw new Error(preview.code);
    expect(preview.value.canClose).toBe(true);
    const previewShares = Object.fromEntries(preview.value.advisors.map((row) => [row.advisorId, row.shareMinor]));

    const closed = await close(periodId);
    expect(closed).toEqual({ ok: true, value: { periodId, version: 3, advisors: 4, writtenOff: 0 } });

    const snapshots = await h.owner().payoutSnapshot.findMany({ where: { periodId } });
    const byAdvisor = Object.fromEntries(snapshots.map((row) => [row.advisorId, row]));
    expect(byAdvisor[advisorIdA]).toMatchObject({ grossCommissionMinor: 100_00n, clawbacksMinor: -30_00n, adjustmentsMinor: 15_00n, splitBp: 6_000, advisorShareMinor: 57_00n, lineCount: 2 });
    expect(byAdvisor[advisorIdB]).toMatchObject({ grossCommissionMinor: 333_33n, splitBp: 5_500, advisorShareMinor: 183_33n, lineCount: 1 });
    expect(byAdvisor[houseX]).toMatchObject({ grossCommissionMinor: 50_00n, splitBp: 0, advisorShareMinor: 0n });
    // The preview showed exactly what the close saved.
    for (const snapshot of snapshots) {
      expect(previewShares[snapshot.advisorId]).toBe(Number(snapshot.advisorShareMinor));
    }

    const period = await h.owner().period.findUniqueOrThrow({ where: { id: periodId } });
    expect(period).toMatchObject({ status: "closed", closedById: managerX, version: 3 });
    expect(await h.owner().auditEvent.findFirst({ where: { orgId: orgX, action: "period.close", subjectId: periodId } })).toMatchObject({ detail: { advisors: 4, writtenOff: 0, version: 3 } });

    // Editing a closed period's line fails at the database, whatever the app does.
    const edit = await h.attempt(managerX, orgX, (tx) => tx.statementLine.update({ where: { id: lineIds[0] }, data: { amountMinor: 1n } }));
    expect(!edit.ok && sqlStateOf(edit.error)).toBe("55000");
    expect(await createAdjustment(h.db(), manager(), { orgId: orgX, periodId, advisorId: advisorIdA, amountMinor: 1_00, reason: "Pozdě" })).toEqual({ ok: false, code: "PERIOD_CLOSED" });
    expect(await close(periodId)).toEqual({ ok: false, code: "PERIOD_CLOSED" });

    const detail = await getPeriodDetail(h.db(), manager(), periodId);
    expect(detail.ok && detail.value.advisors.map((row) => row.shareMinor).toSorted()).toEqual(snapshots.map((row) => Number(row.advisorShareMinor)).toSorted());
  });

  it("recomputes every snapshot from its lines and adjustments (property)", async () => {
    const { orgX, advisorIdA, advisorIdB } = h.world();
    const advisors = [advisorIdA, advisorIdB];
    const splits: Record<string, number> = { [advisorIdA]: 6_000, [advisorIdB]: 5_500 };
    let run = 0;
    const line = fc.record({
      advisor: fc.integer({ min: 0, max: 1 }),
      amountMinor: fc.bigInt({ min: -500_000n, max: 5_000_000n }),
    });
    await fc.assert(
      fc.asyncProperty(fc.array(line, { minLength: 1, maxLength: 12 }), fc.array(fc.record({ advisor: fc.integer({ min: 0, max: 1 }), amountMinor: fc.integer({ min: -100_000, max: 100_000 }).filter((v) => v !== 0) }), { maxLength: 3 }), async (lines, adjustments) => {
        run += 1;
        const month = `2024-${String(run).padStart(2, "0")}`;
        const { periodId } = await ledgerMonth(
          month,
          lines.map((item) => ({ advisorId: advisors[item.advisor] ?? null, amountMinor: item.amountMinor, kind: item.amountMinor < 0n ? "clawback" : "renewal" })),
        );
        for (const adjustment of adjustments) {
          const created = await createAdjustment(h.db(), manager(), { orgId: orgX, periodId, advisorId: advisors[adjustment.advisor], amountMinor: adjustment.amountMinor, reason: "Vlastnost" });
          expect(created.ok).toBe(true);
        }
        expect((await close(periodId)).ok).toBe(true);
        for (const snapshot of await h.owner().payoutSnapshot.findMany({ where: { periodId } })) {
          const own = lines.filter((item) => advisors[item.advisor] === snapshot.advisorId);
          const gross = own.filter((item) => item.amountMinor >= 0n).reduce((sum, item) => sum + item.amountMinor, 0n);
          const clawbacks = own.filter((item) => item.amountMinor < 0n).reduce((sum, item) => sum + item.amountMinor, 0n);
          const adjusted = adjustments.filter((item) => advisors[item.advisor] === snapshot.advisorId).reduce((sum, item) => sum + BigInt(item.amountMinor), 0n);
          expect(snapshot).toMatchObject({ grossCommissionMinor: gross, clawbacksMinor: clawbacks, adjustmentsMinor: adjusted, lineCount: own.length });
          expect(snapshot.advisorShareMinor).toBe(advisorShareMinor({ grossCommissionMinor: gross, clawbacksMinor: clawbacks, adjustmentsMinor: adjusted, splitBp: splits[snapshot.advisorId] ?? -1 }));
        }
      }),
      { numRuns: 8 },
    );
  }, 120_000);

  it("refuses open exceptions unless the manager writes them off", async () => {
    const { orgX, advisorIdA } = h.world();
    const { periodId, lineIds } = await ledgerMonth("2025-04", [{ advisorId: advisorIdA, amountMinor: 100_00n }]);
    const importId = (await h.owner().statementLine.findUniqueOrThrow({ where: { id: lineIds[0] } })).importId;
    const exception = await h.owner().exception.create({
      data: {
        orgId: orgX,
        importId,
        insurerId: insurer.insurerId,
        period: new Date("2025-04-01T00:00:00Z"),
        kind: "missing_payment",
        groupKey: "missing_payment",
        dedupeKey: `missing_payment:ledger-2025-04`,
        advisorId: advisorIdA,
        expectedAmountMinor: 12_40n,
        detail: {},
      },
    });
    const detail = await getPeriodDetail(h.db(), manager(), periodId);
    expect(detail.ok && detail.value.period).toMatchObject({ openExceptions: 1, openExceptionsMinor: 12_40 });

    expect(await close(periodId)).toEqual({ ok: false, code: "CONFLICT", fieldErrors: { writeOffOpen: ["open_exceptions"] } });
    expect(await h.owner().payoutSnapshot.count({ where: { periodId } })).toBe(0);

    expect(await close(periodId, true)).toMatchObject({ ok: true, value: { writtenOff: 1 } });
    expect(await h.owner().exception.findUniqueOrThrow({ where: { id: exception.id } })).toMatchObject({ status: "resolved", resolution: "written_off", version: 2 });
  });

  it("turns a close prepared on old totals into a version conflict, also when the adjustment races it", async () => {
    const { orgX, advisorIdA } = h.world();
    const { periodId } = await ledgerMonth("2025-05", [{ advisorId: advisorIdA, amountMinor: 200_00n }]);
    const prepared = await versionOf(periodId);
    await createAdjustment(h.db(), manager(), { orgId: orgX, periodId, advisorId: advisorIdA, amountMinor: 5_00, reason: "Nová úprava" });
    expect(await closePeriod(h.db(), manager(), { orgId: orgX, periodId, expectedVersion: prepared, writeOffOpen: false })).toEqual({
      ok: false,
      code: "CONFLICT",
      fieldErrors: { expectedVersion: ["stale"] },
    });
    expect(await h.owner().period.findUniqueOrThrow({ where: { id: periodId } })).toMatchObject({ status: "open" });

    // Racing: whichever takes the period's row lock first wins; the other is refused, and the snapshot agrees with the adjustments.
    const version = await versionOf(periodId);
    const [adjustment, closing] = await Promise.all([
      createAdjustment(h.db(), manager(), { orgId: orgX, periodId, advisorId: advisorIdA, amountMinor: 7_00, reason: "Souběžná úprava" }),
      closePeriod(h.db(), manager(), { orgId: orgX, periodId, expectedVersion: version, writeOffOpen: false }),
    ]);
    expect([adjustment.ok, closing.ok].filter(Boolean)).toHaveLength(1);
    if (closing.ok) {
      expect(adjustment).toEqual({ ok: false, code: "PERIOD_CLOSED" });
      expect(await h.owner().payoutSnapshot.findFirstOrThrow({ where: { periodId, advisorId: advisorIdA } })).toMatchObject({ adjustmentsMinor: 5_00n });
    } else {
      expect(closing).toMatchObject({ ok: false, code: "CONFLICT" });
      expect(await h.owner().payoutSnapshot.count({ where: { periodId } })).toBe(0);
      expect((await close(periodId)).ok).toBe(true);
      expect(await h.owner().payoutSnapshot.findFirstOrThrow({ where: { periodId, advisorId: advisorIdA } })).toMatchObject({ adjustmentsMinor: 12_00n });
    }
  });

  it("closes the oldest open period first and waits for matching", async () => {
    const { orgX, managerX } = h.world();
    const earlier = await ledgerMonth("2025-06", []);
    const later = await ledgerMonth("2025-07", []);
    expect(await close(later.periodId)).toEqual({ ok: false, code: "CONFLICT", fieldErrors: { periodId: ["earlier_open"] } });
    const detail = await getPeriodDetail(h.db(), manager(), later.periodId);
    expect(detail.ok && detail.value).toMatchObject({ canClose: false, earlierOpenMonth: "2025-06" });
    expect(await close(earlier.periodId)).toMatchObject({ ok: true, value: { advisors: 0 } });

    await createImportWithLines(h.owner(), orgX, managerX, insurer, "2025-07-01", [{ number: "LED-MATCHING", amountMinor: 1_00n }], "matching");
    expect(await close(later.periodId)).toEqual({ ok: false, code: "CONFLICT", fieldErrors: { periodId: ["matching"] } });
  });

  it("refuses advisors, other tenants and malformed input", async () => {
    const { orgX, orgY } = h.world();
    const { periodId } = await ledgerMonth("2025-08", []);
    const version = await versionOf(periodId);
    const input = { orgId: orgX, periodId, expectedVersion: version, writeOffOpen: false };
    expect(await closePeriod(h.db(), advisorA(), input)).toEqual({ ok: false, code: "FORBIDDEN" });
    expect(await closePeriod(h.db(), strangerY(), input)).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await closePeriod(h.db(), strangerY(), { ...input, orgId: orgY })).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await closePeriod(h.db(), manager(), { ...input, expectedVersion: "1" })).toEqual({ ok: false, code: "VALIDATION" });
    expect(await closePeriod(h.db(), manager(), { ...input, extra: true })).toEqual({ ok: false, code: "VALIDATION" });
    expect(await h.owner().period.findUniqueOrThrow({ where: { id: periodId } })).toMatchObject({ status: "open", version });
    expect(await listPeriods(h.db(), advisorA())).toEqual({ ok: false, code: "FORBIDDEN" });
    expect(await getPeriodDetail(h.db(), strangerY(), periodId)).toEqual({ ok: false, code: "NOT_FOUND" });
  });
});

describe("adjustments", () => {
  it("reference a snapshot of the same advisor from an earlier period only, and validate their input", async () => {
    const { orgX, advisorIdA, advisorIdB, houseY, managerX } = h.world();
    const { periodId } = await ledgerMonth("2025-09", []);
    const snapshotA = await h.owner().payoutSnapshot.findFirstOrThrow({ where: { advisorId: advisorIdA, period: { month: new Date("2025-03-01T00:00:00Z") } }, select: { id: true } });
    const base = { orgId: orgX, periodId, advisorId: advisorIdA, amountMinor: 1_500_00, reason: "Oprava výplaty za březen — chybějící provize" };

    const created = await createAdjustment(h.db(), manager(), { ...base, referencesSnapshotId: snapshotA.id });
    expect(created.ok).toBe(true);
    expect(await h.owner().adjustment.findFirstOrThrow({ where: { periodId } })).toMatchObject({ amountMinor: 1_500_00n, referencesSnapshotId: snapshotA.id, createdById: managerX });
    expect(await h.owner().auditEvent.findFirst({ where: { orgId: orgX, action: "adjustment.create", subjectId: created.ok ? created.value.id : "" } })).toMatchObject({
      detail: { periodId, referencesSnapshot: true },
    });

    expect(await createAdjustment(h.db(), manager(), { ...base, advisorId: advisorIdB, referencesSnapshotId: snapshotA.id })).toEqual({ ok: false, code: "VALIDATION", fieldErrors: { referencesSnapshotId: ["invalid"] } });
    expect(await createAdjustment(h.db(), manager(), { ...base, advisorId: houseY })).toEqual({ ok: false, code: "VALIDATION", fieldErrors: { advisorId: ["unknown"] } });
    expect(await createAdjustment(h.db(), manager(), { ...base, amountMinor: 0 })).toMatchObject({ ok: false, code: "VALIDATION", fieldErrors: { amountMinor: ["invalid"] } });
    expect(await createAdjustment(h.db(), manager(), { ...base, reason: " ab " })).toMatchObject({ ok: false, code: "VALIDATION", fieldErrors: { reason: ["invalid"] } });
    expect(await createAdjustment(h.db(), manager(), { ...base, amountMinor: 1.5 })).toMatchObject({ ok: false, code: "VALIDATION" });
    expect(await createAdjustment(h.db(), advisorA(), base)).toEqual({ ok: false, code: "FORBIDDEN" });
    expect(await createAdjustment(h.db(), strangerY(), base)).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await h.owner().adjustment.count({ where: { periodId } })).toBe(1);
  });
});

describe("advisor splits", () => {
  it("are effective-dated, never reach into a closed period and are managed by managers only", async () => {
    const { orgX, advisorIdA, houseX } = h.world();
    const input = { orgId: orgX, advisorId: advisorIdA, splitBp: 6_500, effectiveFrom: "2025-03" };
    expect(await addSplit(h.db(), manager(), input)).toEqual({ ok: false, code: "VALIDATION", fieldErrors: { effectiveFrom: ["closed_period"] } });
    expect(await addSplit(h.db(), manager(), { ...input, effectiveFrom: "2027-01" })).toEqual({ ok: true, value: { splitBp: 6_500, effectiveFrom: "2027-01" } });
    expect(await addSplit(h.db(), manager(), { ...input, effectiveFrom: "2027-01" })).toEqual({ ok: false, code: "CONFLICT" });
    expect(await addSplit(h.db(), manager(), { ...input, advisorId: houseX, effectiveFrom: "2027-02" })).toEqual({ ok: false, code: "VALIDATION", fieldErrors: { advisorId: ["unknown"] } });
    expect(await addSplit(h.db(), manager(), { ...input, splitBp: 10_001, effectiveFrom: "2027-02" })).toMatchObject({ ok: false, code: "VALIDATION", fieldErrors: { splitBp: ["invalid"] } });
    expect(await addSplit(h.db(), advisorA(), { ...input, effectiveFrom: "2027-02" })).toEqual({ ok: false, code: "FORBIDDEN" });
    expect(await addSplit(h.db(), strangerY(), { ...input, effectiveFrom: "2027-02" })).toEqual({ ok: false, code: "NOT_FOUND" });

    const splits = await listSplits(h.db(), manager(), new Date("2026-12-09T12:00:00Z"));
    if (!splits.ok) throw new Error(splits.code);
    const a = splits.value.advisors.find((advisor) => advisor.advisorId === advisorIdA);
    // In force today: the fixture's 2026-01 split; the 2027 one is future history.
    expect(a?.current).toEqual({ splitBp: 5_000, effectiveFrom: "2026-01" });
    expect(a?.history.map((split) => split.effectiveFrom)).toEqual(["2027-01", "2026-01", "2024-01"]);
    expect(splits.value.advisors.some((advisor) => advisor.advisorId === houseX)).toBe(false);
    expect(await listSplits(h.db(), advisorA())).toEqual({ ok: false, code: "FORBIDDEN" });
  });
});

describe("advisor payouts", () => {
  it("show an advisor their own months and lines only, and a manager any advisor's", async () => {
    const { advisorIdA, advisorIdB } = h.world();
    const own = await getPayouts(h.db(), advisorA(), { month: "2025-03" });
    if (!own.ok) throw new Error(own.code);
    expect(own.value).toMatchObject({ advisorId: advisorIdA, advisorOptions: null });
    expect(own.value.months.find((month) => month.month === "2025-03")).toMatchObject({ closed: true, shareMinor: 57_00 });
    expect(own.value.selected).toMatchObject({ month: "2025-03", closed: true, shareMinor: 57_00, lineCount: 2, adjustments: [{ amountMinor: 15_00 }] });
    expect(own.value.selected?.insurers.flatMap((group) => group.lines.map((line) => line.amountMinor)).toSorted()).toEqual([-30_00, 100_00]);
    // An open period is an estimate.
    expect(own.value.months.some((month) => !month.closed && month.month === "2025-09")).toBe(true);

    // Another advisor's id in the URL is ignored for an advisor: still their own payouts.
    const forged = await getPayouts(h.db(), advisorA(), { advisor: advisorIdB, month: "2025-03" });
    expect(forged.ok && forged.value.advisorId).toBe(advisorIdA);
    expect(await getPayouts(h.db(), advisorB(), { month: "2024-13" })).toEqual({ ok: false, code: "VALIDATION" });
    expect(await getPayouts(h.db(), advisorB(), { month: "2019-01" })).toEqual({ ok: false, code: "NOT_FOUND" });

    const managed = await getPayouts(h.db(), manager(), { advisor: advisorIdB, month: "2025-03" });
    expect(managed.ok && managed.value.selected).toMatchObject({ shareMinor: 183_33, splitBp: 5_500 });
    expect(managed.ok && managed.value.advisorOptions?.some((option) => option.id === advisorIdA)).toBe(true);
    expect(await getPayouts(h.db(), strangerY(), { advisor: advisorIdA })).toEqual({ ok: false, code: "NOT_FOUND" });
  });
});

describe("payout export", () => {
  it("writes the snapshots as formula-safe CSV, audited, for closed periods and managers only", async () => {
    const { orgX } = h.world();
    const period = await h.owner().period.findFirstOrThrow({ where: { orgId: orgX, month: new Date("2025-03-01T00:00:00Z") }, select: { id: true } });
    const csv = await exportPayouts(h.db(), manager(), { orgId: orgX, periodId: period.id });
    if (!csv.ok) throw new Error(csv.code);
    expect(csv.value.fileName).toBe("vyplaty-2025-03.csv");
    expect(csv.value.rows).toBe(4);
    expect(csv.value.body.startsWith('﻿"Poradce";"Období";"Podíl (%)";"Provize";"Storna";"Úpravy";"K výplatě";"Řádků"\r\n')).toBe(true);
    expect(csv.value.body).toContain('"\'=HYPERLINK(""http://example.com"")";"2025-03";"50,00";"10,00";"0,00";"0,00";"5,00";"1"');
    expect(csv.value.body).not.toMatch(/(^|;)"=/m);
    expect(await h.owner().auditEvent.findFirst({ where: { orgId: orgX, action: "payouts.export", subjectId: period.id } })).toMatchObject({ detail: { rows: 4 } });

    const open = await h.owner().period.findFirstOrThrow({ where: { orgId: orgX, month: new Date("2025-09-01T00:00:00Z") }, select: { id: true } });
    expect(await exportPayouts(h.db(), manager(), { orgId: orgX, periodId: open.id })).toEqual({ ok: false, code: "CONFLICT" });
    expect(await exportPayouts(h.db(), advisorA(), { orgId: orgX, periodId: period.id })).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await exportPayouts(h.db(), strangerY(), { orgId: h.world().orgY, periodId: period.id })).toEqual({ ok: false, code: "NOT_FOUND" });
  });
});
