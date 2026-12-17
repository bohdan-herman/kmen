import { randomUUID } from "node:crypto";

import { describe, expect, it } from "vitest";

import { advisorOverview, managerFigures, managerOverview } from "@/features/overview/server/overview";

import { memberCtx } from "../support/contexts";
import { sha256Hex } from "../support/fixtures";
import { setupIsolationWorld } from "../support/isolation";

/**
 * The overview's numbers (04-screens §2, roadmap M7.4) against the shared
 * two-tenant world: org X has one insurer, one imported-but-not-ready
 * statement for November 2026 and a small book per advisor. RLS scopes the
 * advisor's numbers to their own book.
 */

const h = setupIsolationWorld();
const TODAY = "2026-12-10";

describe("manager overview", () => {
  it("counts the period that closes next, waiting files and open exceptions of the organisation only", async () => {
    const { ownerX, orgX } = h.world();
    const owner = h.owner();
    const [insurers, lines, matched, open] = await Promise.all([
      owner.insurer.count({ where: { orgId: orgX, active: true } }),
      owner.statementLine.count({ where: { orgId: orgX, period: h.world().periodMonth } }),
      owner.statementLine.count({ where: { orgId: orgX, period: h.world().periodMonth, matchStatus: "matched" } }),
      owner.exception.count({ where: { orgId: orgX, status: "open" } }),
    ]);

    const figures = await managerFigures(h.db(), memberCtx(ownerX, orgX, "owner"));
    expect(figures).toEqual({
      insurers,
      waitingFiles: 0,
      waitingMonth: null,
      openExceptions: open,
      period: {
        id: h.world().periodX,
        month: "2026-11",
        status: "open",
        statementsReceived: 1,
        statementsImported: 0,
        statementsExpected: insurers,
        lineCount: lines,
        matchedCount: matched,
        openExceptions: open,
        missingCommissionMinor: 0,
        shortPaidMinor: 0,
      },
    });
  });

  it("adds a stored file without an import to the waiting statements and suggests importing it", async () => {
    const { ownerX, orgX, periodMonth } = h.world();
    const sha = sha256Hex(randomUUID());
    await h.owner().statementFile.create({
      data: {
        orgId: orgX,
        insurerId: h.seed().insurers.x,
        period: periodMonth,
        status: "stored",
        originalName: "listopad.csv",
        fileKind: "csv",
        contentType: "text/csv",
        sizeBytes: 10,
        sha256: sha,
        r2Key: `org/${orgX}/statements/${randomUUID()}/${sha}.csv`,
      },
    });
    const overview = await managerOverview(h.db(), memberCtx(ownerX, orgX, "owner"), TODAY);
    expect(overview.figures).toMatchObject({ waitingFiles: 1, waitingMonth: "2026-11" });
    expect(overview.next).toEqual({ kind: "import", files: 1, month: "2026-11" });
    expect(overview.deadlines).not.toBeNull();
    expect(overview.seed).toBeNull();
  });

  it("counts open, awake missing payments as missing commission, the inbox's figure, and short payments apart (M9 review M15)", async () => {
    const { ownerX, orgX, periodMonth } = h.world();
    const seed = h.seed();
    const exception = (
      kind: "missing_payment" | "amount_mismatch",
      amounts: { expected?: bigint; delta?: bigint },
      status: "open" | "resolved" | "dismissed" = "open",
      snoozedUntil: Date | null = null,
    ) => ({
      orgId: orgX,
      importId: seed.imports.x,
      insurerId: seed.insurers.x,
      period: periodMonth,
      kind,
      status,
      resolution: status === "resolved" ? ("claim_raised" as const) : status === "dismissed" ? ("not_an_issue" as const) : null,
      groupKey: `${kind}:TST`,
      dedupeKey: `${kind}:${randomUUID()}`,
      expectedAmountMinor: amounts.expected ?? null,
      amountDeltaMinor: amounts.delta ?? null,
      snoozedUntil,
      detail: {},
    });
    await h.owner().exception.createMany({
      data: [
        exception("missing_payment", { expected: 412_00n }),
        exception("amount_mismatch", { expected: 200_00n, delta: -50_00n }, "resolved"),
        exception("amount_mismatch", { expected: 100_00n, delta: 30_00n }),
        exception("missing_payment", { expected: 999_00n }, "dismissed"),
        exception("missing_payment", { expected: 333_00n }, "resolved"),
        exception("missing_payment", { expected: 777_00n }, "open", new Date("2099-01-01T00:00:00Z")),
        exception("amount_mismatch", { expected: 300_00n, delta: -70_00n }),
      ],
    });
    const figures = await managerFigures(h.db(), memberCtx(ownerX, orgX, "owner"));
    expect(figures.period?.missingCommissionMinor).toBe(412_00);
    expect(figures.period?.shortPaidMinor).toBe(70_00);
  });

  it("shows another tenant nothing of org X", async () => {
    const { ownerY, orgY } = h.world();
    const figures = await managerFigures(h.db(), memberCtx(ownerY, orgY, "owner"));
    expect(figures.waitingFiles).toBe(0);
    expect(figures.period?.missingCommissionMinor ?? 0).toBe(0);
    expect(figures.openExceptions).toBe(await h.owner().exception.count({ where: { orgId: orgY, status: "open" } }));
  });
});

describe("advisor overview", () => {
  it("gives the advisor their own estimate and exceptions only", async () => {
    const { advisorX, orgX, advisorIdA } = h.world();
    const ctx = memberCtx(advisorX, orgX, "advisor", { advisorId: advisorIdA });
    const own = await h.owner().exception.count({ where: { orgId: orgX, status: "open", OR: [{ advisorId: advisorIdA }, { assigneeId: advisorX }] } });

    const overview = await advisorOverview(h.db(), ctx, TODAY);
    // Advisor A's matched line (120 Kč) at a 50 % split plus a 10 Kč adjustment.
    expect(overview.payout).toEqual({ estimate: { month: "2026-11", amountMinor: 70_00 } });
    expect(overview.openExceptions).toBe(own);
    expect(overview.deadlines?.rows.every((row) => row.advisorId === advisorIdA || row.assigneeId === advisorX)).toBe(true);
  });

  it("has no estimate for an advisor without an advisor identity", async () => {
    const { advisorX, orgX } = h.world();
    const overview = await advisorOverview(h.db(), memberCtx(advisorX, orgX, "advisor"), TODAY);
    expect(overview.payout).toEqual({ estimate: null });
  });
});
