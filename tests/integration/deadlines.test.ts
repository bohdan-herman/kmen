import { describe, expect, it } from "vitest";

import { createPolicy } from "@/features/book/server/policies";
import { actOnDeadline, listDeadlines } from "@/features/deadlines/server/deadlines";
import { addDays } from "@/features/legal/dates";
import { todayInPrague } from "@/shared/calendar-day";

import { memberCtx } from "../support/contexts";
import { setupIsolationWorld } from "../support/isolation";

/**
 * Deadlines (M7.1) against Postgres with RLS: computed items per role, the
 * action lifecycle with versions, and what advisors may not do.
 */

const h = setupIsolationWorld();
const db = () => h.db();
const TODAY = todayInPrague();

function ctx() {
  const w = h.world();
  return {
    manager: memberCtx(w.managerX, w.orgX, "manager", { membershipId: w.membershipManagerX }),
    advisorA: memberCtx(w.advisorX, w.orgX, "advisor", { advisorId: w.advisorIdA, membershipId: w.membershipAdvisorX }),
    advisorB: memberCtx(w.advisorBX, w.orgX, "advisor", { advisorId: w.advisorIdB, membershipId: w.membershipAdvisorBX }),
    forged: memberCtx(w.advisorX, w.orgY, "owner"),
  };
}

let counter = 0;
/** A policy whose send-by date falls inside the list's horizon (period end ≈ today + 7 weeks + 10 days). */
async function renewal(advisorId: string): Promise<string> {
  counter += 1;
  const periodEnd = addDays(TODAY, 59);
  const result = await createPolicy(db(), ctx().manager, {
    insurerId: h.seed().insurers.x,
    policyNumber: `DL-${counter}-${Date.now()}`,
    productLine: "household",
    termKind: "indefinite",
    paymentFrequency: "annual",
    startDate: addDays(periodEnd, -729),
    currentPeriodStart: addDays(periodEnd, -364),
    currentPeriodEnd: periodEnd,
    endDate: null,
    status: "active",
    endReason: null,
    premiumAnnualMinor: 250_000,
    vehicleCount: 1,
    advisorId,
    note: "",
    client: { mode: "new", client: { kind: "person", displayName: `Termínová Klientka ${counter}`, ico: "", email: "", phone: "" } },
  });
  if (!result.ok) {
    throw new Error(result.code);
  }
  return result.value.id;
}

describe("deadlines list", () => {
  it("shows an advisor only their own book's renewals, with the rule citation", async () => {
    const mine = await renewal(h.world().advisorIdA);
    const theirs = await renewal(h.world().advisorIdB);
    const asA = await listDeadlines(db(), ctx().advisorA, {}, TODAY);
    const policyIds = asA.items.map((item) => item.policyId);
    expect(policyIds).toContain(mine);
    expect(policyIds).not.toContain(theirs);
    const own = asA.items.find((item) => item.policyId === mine);
    expect(own).toMatchObject({ kind: "renewal_notice", canAct: true, status: "open", version: null });
    expect(own?.citation?.rule.code).toBe("CZ-OZ-2807");
    expect(asA.items.some((item) => item.kind === "statement_overdue")).toBe(false);
    expect(asA.items.find((item) => item.kind === "payout_due")).toMatchObject({ canAct: false });
  });

  it("shows managers everything, filters by advisor and kind, and nothing to a forged context", async () => {
    const theirs = await renewal(h.world().advisorIdB);
    const all = await listDeadlines(db(), ctx().manager, {}, TODAY);
    expect(all.items.map((item) => item.policyId)).toContain(theirs);
    const onlyA = await listDeadlines(db(), ctx().manager, { advisor: h.world().advisorIdA }, TODAY);
    expect(onlyA.items.every((item) => item.advisorId === h.world().advisorIdA)).toBe(true);
    const payouts = await listDeadlines(db(), ctx().manager, { kind: "payout_due" }, TODAY);
    expect(payouts.items.map((item) => item.kind)).toEqual(["payout_due"]);
    const forged = await listDeadlines(db(), ctx().forged, {}, TODAY);
    expect(forged.items.map((item) => item.policyId)).not.toContain(theirs);
  });
});

describe("clawback expectations", () => {
  it("leave the list once the month the storno was due in is closed (M9 review M4)", async () => {
    const id = await renewal(h.world().advisorIdA);
    const endedOn = addDays(TODAY, -10);
    await h.owner().policy.update({ where: { id }, data: { status: "ended", endReason: "notice_client", endDate: new Date(`${endedOn}T00:00:00Z`) } });
    const key = `clawback_expected|clawback:${id}:${endedOn}`;
    const before = await listDeadlines(db(), ctx().manager, { kind: "clawback_expected" }, TODAY);
    const item = before.items.find((entry) => entry.key === key);
    expect(item?.dueOn).toBe(addDays(endedOn, 60));

    const dueMonth = new Date(`${(item?.dueOn ?? "").slice(0, 7)}-01T00:00:00Z`);
    const closed = await h.owner().period.create({ data: { orgId: h.world().orgX, month: dueMonth, status: "closed", closedAt: new Date() }, select: { id: true } });
    try {
      const after = await listDeadlines(db(), ctx().manager, { kind: "clawback_expected" }, TODAY);
      expect(after.items.map((entry) => entry.key)).not.toContain(key);
    } finally {
      await h.owner().period.delete({ where: { id: closed.id } });
    }
    const reopened = await listDeadlines(db(), ctx().manager, { kind: "clawback_expected" }, TODAY);
    expect(reopened.items.map((entry) => entry.key)).toContain(key);
  });
});

describe("deadline actions", () => {
  it("marks done, refuses a stale version, reopens and snoozes", async () => {
    const id = await renewal(h.world().advisorIdA);
    const item = (await listDeadlines(db(), ctx().advisorA, {}, TODAY)).items.find((entry) => entry.policyId === id);
    if (item === undefined) {
      throw new Error("renewal deadline missing");
    }
    const target = { kind: item.kind, subjectKey: item.subjectKey };
    expect(await actOnDeadline(db(), ctx().advisorA, { ...target, version: null, action: { op: "done" } }, TODAY)).toEqual({ ok: true, value: { version: 1 } });
    expect(await actOnDeadline(db(), ctx().manager, { ...target, version: null, action: { op: "reopen" } }, TODAY)).toEqual({ ok: false, code: "VERSION_CONFLICT" });
    expect(await actOnDeadline(db(), ctx().advisorA, { ...target, version: 1, action: { op: "reopen" } }, TODAY)).toEqual({ ok: true, value: { version: 2 } });
    expect(await actOnDeadline(db(), ctx().advisorA, { ...target, version: 2, action: { op: "snooze", until: TODAY } }, TODAY)).toMatchObject({ ok: false, code: "VALIDATION" });
    expect(await actOnDeadline(db(), ctx().advisorA, { ...target, version: 2, action: { op: "snooze", until: addDays(TODAY, 7) } }, TODAY)).toEqual({ ok: true, value: { version: 3 } });
    const after = (await listDeadlines(db(), ctx().advisorA, {}, TODAY)).items.find((entry) => entry.policyId === id);
    expect(after).toMatchObject({ status: "snoozed", snoozedUntil: addDays(TODAY, 7), version: 3 });
  });

  it("leaves the payout day out until the organisation has an advisor and a period (M9 re-check R8)", async () => {
    const w = h.world();
    const org = await h.owner().organization.create({ data: { name: "Bez poradců s.r.o.", createdById: w.ownerX } });
    try {
      await h.owner().membership.create({ data: { orgId: org.id, userId: w.ownerX, role: "owner" } });
      const owner = memberCtx(w.ownerX, org.id, "owner");
      const kinds = async () => (await listDeadlines(db(), owner, {}, TODAY)).items.map((item) => item.kind);
      expect(await kinds()).toEqual([]);
      await h.owner().advisor.create({ data: { orgId: org.id, displayName: "Nová Poradkyně" } });
      expect(await kinds()).toEqual([]);
      await h.owner().period.create({ data: { orgId: org.id, month: new Date("2026-11-01T00:00:00Z") } });
      expect(await kinds()).toEqual(["payout_due"]);
    } finally {
      await h.owner().organization.deleteMany({ where: { id: org.id } });
    }
  });

  it("keeps advisors off colleagues' items, payouts, statements and assignment", async () => {
    const theirs = await renewal(h.world().advisorIdB);
    const item = (await listDeadlines(db(), ctx().manager, {}, TODAY)).items.find((entry) => entry.policyId === theirs);
    const subjectKey = item?.subjectKey ?? "";
    expect(await actOnDeadline(db(), ctx().advisorA, { kind: "renewal_notice", subjectKey, version: null, action: { op: "done" } }, TODAY)).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await actOnDeadline(db(), ctx().advisorA, { kind: "payout_due", subjectKey: "payout:2026-11", version: null, action: { op: "done" } }, TODAY)).toEqual({ ok: false, code: "FORBIDDEN" });
    expect(await actOnDeadline(db(), ctx().advisorA, { kind: "renewal_notice", subjectKey, version: null, action: { op: "assign", assigneeId: h.world().advisorX } }, TODAY)).toEqual({
      ok: false,
      code: "FORBIDDEN",
    });
    expect(await actOnDeadline(db(), ctx().forged, { kind: "renewal_notice", subjectKey, version: null, action: { op: "done" } }, TODAY)).toEqual({ ok: false, code: "NOT_FOUND" });
  });

  it("lets a manager assign a colleague's item to an advisor, who then sees and acts on it", async () => {
    const theirs = await renewal(h.world().advisorIdB);
    const item = (await listDeadlines(db(), ctx().manager, {}, TODAY)).items.find((entry) => entry.policyId === theirs);
    const target = { kind: "renewal_notice" as const, subjectKey: item?.subjectKey ?? "" };
    expect(await actOnDeadline(db(), ctx().manager, { ...target, version: null, action: { op: "assign", assigneeId: h.world().ownerY } }, TODAY)).toMatchObject({
      ok: false,
      code: "VALIDATION",
    });
    expect(await actOnDeadline(db(), ctx().manager, { ...target, version: null, action: { op: "assign", assigneeId: h.world().advisorX } }, TODAY)).toEqual({ ok: true, value: { version: 1 } });
    expect(await actOnDeadline(db(), ctx().advisorA, { ...target, version: 1, action: { op: "note", note: "Volal jsem klientce." } }, TODAY)).toEqual({ ok: true, value: { version: 2 } });
  });
});
