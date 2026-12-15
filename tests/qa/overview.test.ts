import { afterEach, describe, expect, it, vi } from "vitest";

import { effectiveStatus } from "@/features/deadlines/grouping";
import { actOnDeadline, listDeadlines } from "@/features/deadlines/server/deadlines";
import { addDays } from "@/features/legal/dates";
import { getInbox } from "@/features/matching/server/inbox";
import { advisorOverview, managerFigures, managerOverview } from "@/features/overview/server/overview";
import type { Result } from "@/server/errors";
import { weekStart } from "@/shared/calendar-day";

import { qaInsurer, setupQaWorld } from "./support";
import { deadlinePolicy } from "./support-ledger";
import { type ExceptionSpec, qaExceptions, qaImport } from "./support-matching";
import { dropOrg, type QaOrg, qaOrg } from "./support-orgs";

/**
 * The overview's figures against the screens they summarise (04-screens §2 as
 * changed in the M9 review): *Chybějící provize* is the inbox's *chybí* for
 * the same month (open, awake missing payments), and *Termíny tento týden*
 * counts the open items due from today to Sunday of the deadlines list, with
 * overdue items only counted beside it. Each test uses its own organisation,
 * so the expected sets are exact.
 */

const h = setupQaWorld();

function unwrap<T>(result: Result<T>): T {
  if (!result.ok) {
    throw new Error(`expected ok, got ${result.code}`);
  }
  return result.value;
}

function utcToday(): string {
  return new Date().toISOString().slice(0, 10);
}

/** An organisation with an open period for `month` and one import of one line (the figure is null until the month has lines). */
async function monthWithImport(month: string): Promise<{ org: QaOrg; insurerId: string; importId: string }> {
  const org = await qaOrg(h.owner());
  await h.owner().period.create({ data: { orgId: org.orgId, month: new Date(`${month}-01T00:00:00Z`) } });
  const insurerId = await qaInsurer(h.owner(), org.orgId);
  const { importId } = await qaImport(h.owner(), org.orgId, org.owner.userId, insurerId, month, [{ number: "OV-1", amountMinor: 100_00n }]);
  return { org, insurerId, importId };
}

describe("overview: Chybějící provize = the inbox's chybí for the same month", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("sums open, awake missing payments only — the inbox's figure — for the period that closes next", async () => {
    const { org, insurerId, importId } = await monthWithImport("2026-11");
    try {
      const target = { orgId: org.orgId, insurerId, importId, month: "2026-11" };
      const today = utcToday();
      const specs: ExceptionSpec[] = [
        { kind: "missing_payment", expectedMinor: 1_000_00n },
        { kind: "missing_payment", expectedMinor: 250_50n, assigneeId: org.owner.userId },
        { kind: "missing_payment", expectedMinor: null },
        // Snoozed into the future: neither the inbox nor the figure.
        { kind: "missing_payment", expectedMinor: 7_000_00n, snoozedUntil: addDays(today, 5) },
        // A snooze that ended today: awake in both.
        { kind: "missing_payment", expectedMinor: 30_00n, snoozedUntil: today },
        { kind: "missing_payment", expectedMinor: 9_999_00n, status: "resolved", resolution: "written_off" },
        { kind: "amount_mismatch", expectedMinor: 500_00n, actualMinor: 400_00n, deltaMinor: -100_00n },
      ];
      await qaExceptions(h.owner(), target, specs);
      // Another month's missing payment counts in neither.
      const { importId: other } = await qaImport(h.owner(), org.orgId, org.owner.userId, insurerId, "2026-12", [{ number: "OV-2", amountMinor: 1n }]);
      await qaExceptions(h.owner(), { ...target, importId: other, month: "2026-12" }, [{ kind: "missing_payment", expectedMinor: 123_00n }]);

      const figures = await managerFigures(h.db(), org.owner.ctx, today);
      const inbox = unwrap(await getInbox(h.db(), org.owner.ctx, { period: "2026-11" }));
      expect(figures.period).toMatchObject({ month: "2026-11", missingCommissionMinor: 1_280_50, shortPaidMinor: 100_00 });
      expect(inbox.missingMinor).toBe(1_280_50);
      expect(figures.period?.missingCommissionMinor).toBe(inbox.missingMinor);
      // The open-exception count of the period is the inbox's open count plus what is snoozed.
      expect(figures.period?.openExceptions).toBe(inbox.openCount + inbox.snoozedCount);
    } finally {
      await dropOrg(h.owner(), org);
    }
  });

  it("is null while the month has no lines, and moves with a decision taken in the inbox", async () => {
    const org = await qaOrg(h.owner());
    try {
      await h.owner().period.create({ data: { orgId: org.orgId, month: new Date("2026-10-01T00:00:00Z") } });
      expect((await managerFigures(h.db(), org.owner.ctx, utcToday())).period).toMatchObject({ month: "2026-10", missingCommissionMinor: null, lineCount: 0 });
      const insurerId = await qaInsurer(h.owner(), org.orgId);
      const { importId } = await qaImport(h.owner(), org.orgId, org.owner.userId, insurerId, "2026-10", [{ number: "OV-3", amountMinor: 1n }]);
      const [first = ""] = await qaExceptions(h.owner(), { orgId: org.orgId, insurerId, importId, month: "2026-10" }, [
        { kind: "missing_payment", expectedMinor: 400_00n },
        { kind: "missing_payment", expectedMinor: 600_00n },
      ]);
      expect((await managerFigures(h.db(), org.owner.ctx, utcToday())).period?.missingCommissionMinor).toBe(1_000_00);
      await h.owner().exception.update({ where: { id: first }, data: { status: "resolved", resolution: "claim_raised", resolvedAt: new Date() } });
      const figure = (await managerFigures(h.db(), org.owner.ctx, utcToday())).period?.missingCommissionMinor;
      expect(figure).toBe(600_00);
      expect(unwrap(await getInbox(h.db(), org.owner.ctx, { period: "2026-10" })).missingMinor).toBe(figure);
    } finally {
      await dropOrg(h.owner(), org);
    }
  });

  it("QA-15: at Prague midnight the overview and the inbox agree on a snooze that ends today", async () => {
    const { org, insurerId, importId } = await monthWithImport("2026-11");
    try {
      // 00:30 in Prague on 16 December is still 15 December in UTC.
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2026-12-15T23:30:00Z"));
      await qaExceptions(h.owner(), { orgId: org.orgId, insurerId, importId, month: "2026-11" }, [
        { kind: "missing_payment", expectedMinor: 100_00n },
        { kind: "missing_payment", expectedMinor: 50_00n, snoozedUntil: "2026-12-16" },
      ]);
      const overview = await managerOverview(h.db(), org.owner.ctx);
      const inbox = unwrap(await getInbox(h.db(), org.owner.ctx, { period: "2026-11" }));
      // "Today" is the day in Prague (src/shared/calendar-day.ts): the snooze has ended, both show 150 Kč.
      expect(overview.figures?.period?.missingCommissionMinor).toBe(inbox.missingMinor);
    } finally {
      vi.useRealTimers();
      await dropOrg(h.owner(), org);
    }
  });
});

describe("overview: Termíny tento týden = today to Sunday of the deadlines list", () => {
  /** Expected from the deadlines list itself: open (or snooze ended) and due from today to Sunday. */
  function thisWeek(items: Awaited<ReturnType<typeof listDeadlines>>["items"], today: string) {
    const sunday = addDays(weekStart(today), 6);
    return items.filter((item) => effectiveStatus(item, today) === "open" && item.dueOn >= today && item.dueOn <= sunday);
  }

  function overdue(items: Awaited<ReturnType<typeof listDeadlines>>["items"], today: string) {
    return items.filter((item) => effectiveStatus(item, today) === "open" && item.dueOn < today);
  }

  /** Send-by dates of the renewals, in days from today. */
  const OFFSETS = [-2, 0, 1, 4, 5, 6, 12] as const;

  async function renewalsAround(org: QaOrg, today: string, advisorId: string) {
    const insurerId = await qaInsurer(h.owner(), org.orgId);
    const make = (offset: number) => deadlinePolicy(h.owner(), org.orgId, { advisorId, insurerId, sendBy: addDays(today, offset) });
    return { insurerId, policies: await Promise.all(OFFSETS.map(make)) };
  }

  for (const [label, today] of [
    ["a Wednesday", "2032-03-10"],
    ["a Monday", "2032-03-08"],
    ["a Sunday", "2032-03-14"],
  ] as const) {
    it(`manager on ${label}: the count, rows, kinds and overdue figure equal the list's items`, async () => {
      const org = await qaOrg(h.owner());
      try {
        const { policies } = await renewalsAround(org, today, org.houseId);
        // One item done this month and one snoozed past today leave the week; a snooze that ended comes back.
        const [, , done, , snoozed, ended] = policies;
        const act = async (policy: (typeof policies)[number] | undefined, action: object) =>
          unwrap(await actOnDeadline(h.db(), org.owner.ctx, { kind: "renewal_notice", subjectKey: `policy:${policy?.id}:${policy?.periodEnd}`, version: null, action }, addDays(today, -3)));
        await act(done, { op: "done" });
        await act(snoozed, { op: "snooze", until: addDays(today, 9) });
        await act(ended, { op: "snooze", until: today });
        const items = (await listDeadlines(h.db(), org.owner.ctx, {}, today)).items;
        const overview = await managerOverview(h.db(), org.owner.ctx, today);
        const due = thisWeek(items, today);
        expect(overview.deadlines?.count).toBe(due.length);
        expect(overview.deadlines?.rows.map((row) => row.key)).toEqual(due.toSorted((a, b) => a.dueOn.localeCompare(b.dueOn) || a.key.localeCompare(b.key)).slice(0, 5).map((row) => row.key));
        expect(overview.deadlines?.overdue).toBe(overdue(items, today).length);
        const byKind: Record<string, number> = {};
        for (const item of due) {
          byKind[item.kind] = (byKind[item.kind] ?? 0) + 1;
        }
        expect(overview.deadlines?.byKind).toEqual(byKind);
        // The renewals by hand: due today .. Sunday, minus done and snoozed, plus the ended snooze.
        const sunday = addDays(weekStart(today), 6);
        const mine = new Set(policies.map((policy) => policy.id));
        const expectedRenewals = policies
          .filter((policy, index) => policy !== done && policy !== snoozed && addDays(today, OFFSETS[index] ?? 0) >= today && addDays(today, OFFSETS[index] ?? 0) <= sunday)
          .map((policy) => policy.id)
          .toSorted();
        expect(due.filter((item) => item.policyId !== null && mine.has(item.policyId)).map((item) => item.policyId).toSorted()).toEqual(expectedRenewals);
      } finally {
        await dropOrg(h.owner(), org);
      }
    });
  }

  it("advisor: only their own and assigned items count; the next item is a renewal they can act on", async () => {
    const org = await qaOrg(h.owner(), [
      { name: "Poradce A", role: "advisor" },
      { name: "Poradce B", role: "advisor" },
    ]);
    try {
      const [a, b] = org.members as [(typeof org.members)[number], (typeof org.members)[number]];
      const today = "2032-03-10";
      const own = await renewalsAround(org, today, a.advisorId ?? "");
      const colleague = await renewalsAround(org, today, b.advisorId ?? "");
      // B's renewal due Sunday (+4), assigned to A by the owner.
      const friday = colleague.policies[3];
      unwrap(await actOnDeadline(h.db(), org.owner.ctx, { kind: "renewal_notice", subjectKey: `policy:${friday?.id}:${friday?.periodEnd}`, version: null, action: { op: "assign", assigneeId: a.userId } }, today));
      const overview = await advisorOverview(h.db(), a.ctx, today);
      const items = (await listDeadlines(h.db(), a.ctx, { mine: true }, today)).items;
      const due = thisWeek(items, today);
      expect(overview.deadlines?.count).toBe(due.length);
      const ids = new Set(due.map((item) => item.policyId));
      // Own: today, +1 and +4 (Sunday 14 March); B's Sunday item as assignee.
      for (const policy of own.policies.slice(1, 4)) {
        expect(ids.has(policy.id)).toBe(true);
      }
      expect(ids.has(friday?.id ?? "")).toBe(true);
      expect(colleague.policies.filter((policy) => policy !== friday).some((policy) => ids.has(policy.id))).toBe(false);
      expect(overview.deadlines?.next).toMatchObject({ kind: "renewal_notice", canAct: true, dueOn: today });
    } finally {
      await dropOrg(h.owner(), org);
    }
  });
});
