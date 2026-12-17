import { describe, expect, it } from "vitest";

import { getInbox } from "@/features/matching/server/inbox";
import { matchImport } from "@/features/matching/server/match-import";
import { managerFigures } from "@/features/overview/server/overview";
import { discardStatement } from "@/features/statements/server/files";
import { JOB_TX_LIMITS, withUserTx } from "@/server/db/tx";
import type { Result } from "@/server/errors";
import { commissionMinor, instalmentMinor } from "@/shared/commission";

import { createAgreement, createImportWithLines, createInsurer, createPolicy, type BookInsurer } from "../support/matching-book";
import { setupQaWorld } from "./support";
import { dropOrg, type QaOrg, qaOrg } from "./support-orgs";

/**
 * Discarding a statement (the fix of QA-52): every exception matching drew
 * from the statement's imports leaves the inbox, the period's figures and the
 * close check; nothing of other statements changes; and what other
 * statements concluded *because of* the discarded one does not stay behind.
 * Matching runs for real (`matchImport` as the manager, through RLS).
 */

const h = setupQaWorld();
const MONTH = "2026-11";
const PREMIUM = 1_200_000n;
const RENEWAL = commissionMinor(instalmentMinor(PREMIUM, "monthly"), 1_000);

function unwrap<T>(result: Result<T>): T {
  if (!result.ok) {
    throw new Error(`expected ok, got ${result.code}`);
  }
  return result.value;
}

function code(): string {
  return Array.from({ length: 3 }, () => String.fromCharCode(65 + Math.floor(Math.random() * 26))).join("");
}

/** An organisation with an open November, one insurer with a 10 % renewal agreement and `count` monthly policies (D-0001…). */
async function book(count: number): Promise<{ org: QaOrg; insurer: BookInsurer; policies: string[] }> {
  const org = await qaOrg(h.owner());
  await h.owner().period.create({ data: { orgId: org.orgId, month: new Date(`${MONTH}-01T00:00:00Z`) } });
  const insurer = await createInsurer(h.owner(), org.orgId, code());
  await createAgreement(h.owner(), org.orgId, insurer.insurerId, { productLine: "household", effectiveFrom: "2020-01-01", firstYearRateBp: 2_000, renewalRateBp: 1_000 });
  const policies: string[] = [];
  for (let index = 1; index <= count; index += 1) {
    policies.push(
      await createPolicy(h.owner(), org.orgId, insurer, { number: `D-${String(index).padStart(4, "0")}`, clientName: `Klient ${String(index)}`, advisorId: org.houseId, start: "2024-01-01", premiumAnnualMinor: PREMIUM }),
    );
  }
  return { org, insurer, policies };
}

async function match(org: QaOrg, importId: string): Promise<void> {
  await withUserTx(h.db(), org.owner.ctx, (tx) => matchImport(tx, org.orgId, importId, () => Promise.resolve()), JOB_TX_LIMITS);
}

async function fileOf(importId: string): Promise<string> {
  return (await h.owner().statementImport.findUniqueOrThrow({ where: { id: importId }, select: { fileId: true } })).fileId;
}

describe("discard: the statement's exceptions are gone", () => {
  it("every kind matching raised from the statement leaves the inbox, the period figures and the counts; another insurer's stay", async () => {
    const { org, insurer, policies } = await book(4);
    try {
      // D-0001 paid right, D-0002 paid short, an unknown number, D-0003 and D-0004 unpaid (missing payments).
      const wrong = await createImportWithLines(h.owner(), org.orgId, org.owner.userId, insurer, `${MONTH}-01`, [
        { number: "D-0001", amountMinor: RENEWAL, premiumBaseMinor: instalmentMinor(PREMIUM, "monthly") },
        { number: "D-0002", amountMinor: RENEWAL - 10_00n, premiumBaseMinor: instalmentMinor(PREMIUM, "monthly") },
        { number: "NEZNAMA-9", amountMinor: 5_00n, clientName: "Nikdo" },
      ]);
      await match(org, wrong.importId);
      // Another insurer's statement of the same month, with exceptions of its own.
      const other = await createInsurer(h.owner(), org.orgId, code());
      await createPolicy(h.owner(), org.orgId, other, { number: "O-0001", clientName: "Jiný Klient", advisorId: org.houseId, start: "2024-01-01", premiumAnnualMinor: PREMIUM });
      const kept = await createImportWithLines(h.owner(), org.orgId, org.owner.userId, other, `${MONTH}-01`, [{ number: "CIZI-1", amountMinor: 1_00n }]);
      await match(org, kept.importId);

      const raised = await h.owner().exception.groupBy({ by: ["kind"], where: { importId: wrong.importId, status: "open" }, _count: { _all: true } });
      expect(Object.fromEntries(raised.map((row) => [row.kind, row._count._all]))).toMatchObject({ amount_mismatch: 1, unknown_policy: 1, missing_payment: 2 });
      const keptBefore = await h.owner().exception.findMany({ where: { importId: kept.importId }, select: { id: true, status: true, version: true }, orderBy: { id: "asc" } });
      expect(keptBefore.length).toBeGreaterThan(0);
      const before = unwrap(await getInbox(h.db(), org.owner.ctx, { period: MONTH }));
      expect(before.missingMinor).toBeGreaterThan(0);

      expect(await discardStatement(h.db(), org.owner.ctx, { orgId: org.orgId, fileId: await fileOf(wrong.importId) })).toEqual({ ok: true, value: null });

      expect(await h.owner().exception.count({ where: { importId: wrong.importId } })).toBe(0);
      expect(await h.owner().exception.count({ where: { policyId: { in: policies } } })).toBe(0);
      const after = unwrap(await getInbox(h.db(), org.owner.ctx, { period: MONTH }));
      expect(after.openCount).toBe(keptBefore.filter((row) => row.status === "open").length);
      // `=== 0`, as the toolbar compares it (the sum of no groups is -0, which the toolbar hides too).
      expect(after.missingMinor === 0).toBe(true);
      const figures = await managerFigures(h.db(), org.owner.ctx, new Date().toISOString().slice(0, 10));
      expect(figures.period).toMatchObject({ month: MONTH, openExceptions: after.openCount, missingCommissionMinor: 0, lineCount: 1 });
      expect(await h.owner().exception.findMany({ where: { importId: kept.importId }, select: { id: true, status: true, version: true }, orderBy: { id: "asc" } })).toEqual(keptBefore);
    } finally {
      await dropOrg(h.owner(), org);
    }
  });

  it("an advisor's inbox loses the discarded statement's exceptions too; advisors cannot discard", async () => {
    const org = await qaOrg(h.owner(), [{ name: "Poradce", role: "advisor" }]);
    try {
      const advisor = org.members[0];
      if (advisor === undefined || advisor.advisorId === null) {
        throw new Error("unreachable: qaOrg creates the advisor");
      }
      await h.owner().period.create({ data: { orgId: org.orgId, month: new Date(`${MONTH}-01T00:00:00Z`) } });
      const insurer = await createInsurer(h.owner(), org.orgId, code());
      await createAgreement(h.owner(), org.orgId, insurer.insurerId, { productLine: "household", effectiveFrom: "2020-01-01", firstYearRateBp: 2_000, renewalRateBp: 1_000 });
      await createPolicy(h.owner(), org.orgId, insurer, { number: "A-0001", clientName: "Poradcův Klient", advisorId: advisor.advisorId, start: "2024-01-01", premiumAnnualMinor: PREMIUM });
      const statement = await createImportWithLines(h.owner(), org.orgId, org.owner.userId, insurer, `${MONTH}-01`, [{ number: "JINA-1", amountMinor: 1_00n }]);
      await match(org, statement.importId);
      expect(unwrap(await getInbox(h.db(), advisor.ctx, { period: MONTH })).openCount).toBe(1);
      const fileId = await fileOf(statement.importId);
      expect(await discardStatement(h.db(), advisor.ctx, { orgId: org.orgId, fileId })).toEqual({ ok: false, code: "NOT_FOUND" });
      unwrap(await discardStatement(h.db(), org.owner.ctx, { orgId: org.orgId, fileId }));
      expect(unwrap(await getInbox(h.db(), advisor.ctx, { period: MONTH })).openCount).toBe(0);
    } finally {
      await dropOrg(h.owner(), org);
    }
  });

  it("QA-53: discarding the first of two copies of a statement leaves no lines of the second stuck as duplicates of it", async () => {
    const { org, insurer, policies } = await book(2);
    try {
      const lines = [
        { number: "D-0001", amountMinor: RENEWAL, premiumBaseMinor: instalmentMinor(PREMIUM, "monthly") },
        { number: "D-0002", amountMinor: RENEWAL, premiumBaseMinor: instalmentMinor(PREMIUM, "monthly") },
      ];
      // The same statement uploaded twice (e.g. its CSV and its XLSX export: different bytes, same lines).
      const first = await createImportWithLines(h.owner(), org.orgId, org.owner.userId, insurer, `${MONTH}-01`, lines);
      await match(org, first.importId);
      const second = await createImportWithLines(h.owner(), org.orgId, org.owner.userId, insurer, `${MONTH}-01`, lines);
      await match(org, second.importId);
      expect(await h.owner().statementLine.count({ where: { importId: second.importId, matchStatus: "ignored" } })).toBe(2);
      expect(await h.owner().exception.count({ where: { importId: second.importId, kind: "duplicate_line", status: "open" } })).toBe(2);

      // The manager keeps the second copy and discards the first.
      unwrap(await discardStatement(h.db(), org.owner.ctx, { orgId: org.orgId, fileId: await fileOf(first.importId) }));

      // The second copy's lines are now the only ones of the month: they must pay their policies (or at least
      // be flagged as missing), not stay "duplicates" of lines that no longer exist.
      const stuck = await h.owner().statementLine.count({ where: { importId: second.importId, matchStatus: "ignored", matchReason: { path: ["duplicateOfImportId"], equals: first.importId } } });
      const danglingExceptions = await h.owner().exception.count({ where: { importId: second.importId, kind: "duplicate_line", status: "open" } });
      const paidOrMissing = await Promise.all(
        policies.map(async (policyId) =>
          (await h.owner().statementLine.count({ where: { policyId, matchStatus: "matched" } })) + (await h.owner().exception.count({ where: { policyId, kind: "missing_payment", status: "open" } })),
        ),
      );
      expect({ stuck, danglingExceptions, paidOrMissing }).toEqual({ stuck: 0, danglingExceptions: 0, paidOrMissing: [1, 1] });
    } finally {
      await dropOrg(h.owner(), org);
    }
  });
});
