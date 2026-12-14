import { beforeAll, describe, expect, it } from "vitest";

import { actOnDeadline, type DeadlineItemDto, listDeadlines } from "@/features/deadlines/server/deadlines";
import { groupDeadlines } from "@/features/deadlines/grouping";
import { addDays } from "@/features/legal/dates";
import type { MemberContext } from "@/server/auth/context";

import { createImportWithLines } from "../support/matching-book";
import { qaInsurer, setupQaWorld } from "./support";
import { deadlinePolicy } from "./support-ledger";

/**
 * Deadlines (US-50, 04-screens §10, architecture §6.2/§9.2): the computed
 * list per role and filter against the exact rows behind it, the action
 * lifecycle (lazy creation, versions, validation), the week grouping and
 * tenant isolation. A fixed "today" far from the fixture's dates keeps the
 * expected sets exact.
 */

const h = setupQaWorld();
/** A Wednesday: this week is 3.–9. 3., next week 10.–16. 3. */
const TODAY = "2031-03-05";

let insurer: string;
const p: Record<string, { id: string; periodEnd: string }> = {};

function renewalKey(policy: { id: string; periodEnd: string }): string {
  return `renewal_notice|policy:${policy.id}:${policy.periodEnd}`;
}

async function list(member: MemberContext, filter: Record<string, unknown> = {}): Promise<DeadlineItemDto[]> {
  return (await listDeadlines(h.db(), member, filter, TODAY)).items;
}

function keysOf(items: readonly DeadlineItemDto[], kind?: DeadlineItemDto["kind"]): string[] {
  return items
    .filter((item) => kind === undefined || item.kind === kind)
    .map((item) => item.key)
    .toSorted();
}

beforeAll(async () => {
  const w = h.world();
  const owner = h.owner();
  insurer = await qaInsurer(owner, w.orgX, "Termínová pojišťovna");
  const make = (key: string, spec: Parameters<typeof deadlinePolicy>[2]) => deadlinePolicy(owner, w.orgX, spec).then((made) => (p[key] = made));
  await make("aSoon", { advisorId: w.advisorIdA, insurerId: insurer, sendBy: addDays(TODAY, 2) });
  await make("aOverdue", { advisorId: w.advisorIdA, insurerId: insurer, sendBy: addDays(TODAY, -5) });
  await make("bNext", { advisorId: w.advisorIdB, insurerId: insurer, sendBy: addDays(TODAY, 8) });
  await make("aTooFar", { advisorId: w.advisorIdA, insurerId: insurer, sendBy: addDays(TODAY, 80) });
  await make("aTooOld", { advisorId: w.advisorIdA, insurerId: insurer, sendBy: addDays(TODAY, -30) });
  await make("aFixed", { advisorId: w.advisorIdA, insurerId: insurer, sendBy: addDays(TODAY, 3), termKind: "fixed" });
  await make("aEnded", { advisorId: w.advisorIdA, insurerId: insurer, endedOn: addDays(TODAY, -10) });
  await make("bEndedWithStorno", { advisorId: w.advisorIdB, insurerId: insurer, endedOn: addDays(TODAY, -20) });
  // The storno of `bEndedWithStorno` already arrived: no clawback item for it.
  const { lineIds } = await createImportWithLines(owner, w.orgX, w.managerX, { insurerId: insurer, rules: [] }, "2031-02-01", [
    { number: "STORNO-1", amountMinor: -500_00n, kind: "clawback" },
  ]);
  await owner.statementLine.updateMany({ where: { id: { in: lineIds } }, data: { policyId: p.bEndedWithStorno?.id, advisorId: w.advisorIdB, matchStatus: "matched" } });
});

describe("deadlines list: exact items per kind and role", () => {
  it("a manager sees every computed item of the book, and nothing outside the window", async () => {
    const items = await list(h.actors().manager);
    expect(keysOf(items, "renewal_notice")).toEqual([p.aSoon, p.aOverdue, p.bNext].map((policy) => renewalKey(policy ?? { id: "", periodEnd: "" })).toSorted());
    expect(keysOf(items, "clawback_expected")).toEqual([`clawback_expected|clawback:${p.aEnded?.id}:${addDays(TODAY, -10)}`]);
    expect(items.filter((item) => item.kind === "payout_due").map((item) => [item.subjectKey, item.dueOn])).toEqual([["payout:2031-02", "2031-03-10"]]);
    // One overdue statement per active insurer (January's; February's is not yet within a week of due).
    const activeInsurers = await h.owner().insurer.findMany({ where: { orgId: h.world().orgX, active: true }, select: { id: true } });
    expect(keysOf(items, "statement_overdue")).toEqual(activeInsurers.map((row) => `statement_overdue|insurer:${row.id}:2031-01`).toSorted());
    expect(new Set(items.map((item) => item.key)).size).toBe(items.length);
    const soon = items.find((item) => item.policyId === p.aSoon?.id);
    expect(soon).toMatchObject({ dueOn: addDays(TODAY, 2), status: "open", version: null, canAct: true, advisorId: h.world().advisorIdA });
  });

  it("an advisor sees their own book's renewals and clawbacks and the payout day, nothing of a colleague's and no statements", async () => {
    const items = await list(h.actors().advisorA);
    expect(keysOf(items, "renewal_notice")).toEqual([p.aSoon, p.aOverdue].map((policy) => renewalKey(policy ?? { id: "", periodEnd: "" })).toSorted());
    expect(items.filter((item) => item.kind === "clawback_expected").map((item) => item.policyId)).toEqual([p.aEnded?.id]);
    expect(items.some((item) => item.kind === "statement_overdue")).toBe(false);
    expect(items.find((item) => item.kind === "payout_due")).toMatchObject({ canAct: false });
    expect(items.some((item) => item.advisorId === h.world().advisorIdB)).toBe(false);
    const itemsB = await list(h.actors().advisorB);
    expect(keysOf(itemsB, "renewal_notice")).toEqual([renewalKey(p.bNext ?? { id: "", periodEnd: "" })]);
    expect(itemsB.some((item) => item.kind === "clawback_expected")).toBe(false);
  });

  it("filters by kind, advisor and 'mine', alone and combined", async () => {
    const m = h.actors().manager;
    const all = await list(m);
    for (const kind of ["renewal_notice", "statement_overdue", "clawback_expected", "payout_due"] as const) {
      expect(keysOf(await list(m, { kind }))).toEqual(keysOf(all, kind));
    }
    const byA = await list(m, { advisor: h.world().advisorIdA });
    expect(keysOf(byA)).toEqual(keysOf(all.filter((item) => item.advisorId === h.world().advisorIdA)));
    expect(keysOf(await list(m, { advisor: h.world().advisorIdA, kind: "clawback_expected" }))).toEqual(keysOf(byA, "clawback_expected"));
    // "Mine" for an advisor is their own book; for a manager without an advisor identity: what is assigned to them.
    expect(keysOf(await list(h.actors().advisorA, { mine: true }))).toEqual(keysOf((await list(h.actors().advisorA)).filter((item) => item.advisorId === h.world().advisorIdA)));
    expect(await list(m, { mine: true })).toEqual([]);
    // Another tenant's advisor id filters everything away.
    expect(await list(m, { advisor: h.world().houseY })).toEqual([]);
  });

  it("another organisation's member sees none of these items", async () => {
    const items = await list(h.actors().ownerY);
    const ours = new Set(Object.values(p).map((policy) => policy.id));
    expect(items.some((item) => item.policyId !== null && ours.has(item.policyId))).toBe(false);
    expect(items.some((item) => item.kind === "statement_overdue" && item.subjectKey.includes(insurer))).toBe(false);
  });
});

describe("deadline actions", () => {
  it("creates the action row lazily on the first act, with the server-derived due date and advisor", async () => {
    const policy = p.aSoon ?? { id: "", periodEnd: "" };
    const subjectKey = `policy:${policy.id}:${policy.periodEnd}`;
    expect(await h.owner().deadlineAction.count({ where: { orgId: h.world().orgX, subjectKey } })).toBe(0);
    expect(await actOnDeadline(h.db(), h.actors().advisorA, { kind: "renewal_notice", subjectKey, version: null, action: { op: "note", note: "Klient chce změnu." } }, TODAY)).toEqual({
      ok: true,
      value: { version: 1 },
    });
    const rows = await h.owner().deadlineAction.findMany({ where: { orgId: h.world().orgX, subjectKey } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: "open", note: "Klient chce změnu.", policyId: policy.id, advisorId: h.world().advisorIdA, dueOn: new Date(`${addDays(TODAY, 2)}T00:00:00Z`) });
    const item = (await list(h.actors().manager)).find((entry) => entry.policyId === policy.id);
    expect(item).toMatchObject({ note: "Klient chce změnu.", version: 1 });
    expect(await h.owner().auditEvent.count({ where: { orgId: h.world().orgX, action: "deadline.note", subjectId: rows[0]?.id } })).toBe(1);
  });

  it("two people acting on a fresh deadline at once: one wins, the other gets a version conflict", async () => {
    const policy = p.bNext ?? { id: "", periodEnd: "" };
    const input = { kind: "renewal_notice" as const, subjectKey: `policy:${policy.id}:${policy.periodEnd}`, version: null, action: { op: "done" as const } };
    const results = await Promise.all([actOnDeadline(h.db(), h.actors().manager, input, TODAY), actOnDeadline(h.db(), h.actors().owner, input, TODAY)]);
    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(results.filter((result) => !result.ok)).toEqual([{ ok: false, code: "VERSION_CONFLICT" }]);
    expect(await h.owner().deadlineAction.count({ where: { orgId: h.world().orgX, subjectKey: input.subjectKey } })).toBe(1);
    // A stale version afterwards is a conflict too; the current one works.
    expect(await actOnDeadline(h.db(), h.actors().manager, { ...input, version: 7, action: { op: "reopen" } }, TODAY)).toEqual({ ok: false, code: "VERSION_CONFLICT" });
    expect(await actOnDeadline(h.db(), h.actors().manager, { ...input, version: 1, action: { op: "reopen" } }, TODAY)).toEqual({ ok: true, value: { version: 2 } });
  });

  it("validates notes, snooze dates, subject keys and assignees", async () => {
    const m = h.actors().manager;
    const policy = p.aOverdue ?? { id: "", periodEnd: "" };
    const base = { kind: "renewal_notice" as const, subjectKey: `policy:${policy.id}:${policy.periodEnd}`, version: null };
    expect(await actOnDeadline(h.db(), m, { ...base, action: { op: "note", note: "x".repeat(501) } }, TODAY)).toMatchObject({ ok: false, code: "VALIDATION" });
    expect(await actOnDeadline(h.db(), m, { ...base, action: { op: "snooze", until: TODAY } }, TODAY)).toMatchObject({ ok: false, code: "VALIDATION" });
    expect(await actOnDeadline(h.db(), m, { ...base, action: { op: "snooze", until: "2031-02-30" } }, TODAY)).toMatchObject({ ok: false, code: "VALIDATION" });
    expect(await actOnDeadline(h.db(), m, { ...base, kind: "clawback_expected", action: { op: "done" } }, TODAY)).toMatchObject({ ok: false, code: "VALIDATION" });
    expect(await actOnDeadline(h.db(), m, { ...base, action: { op: "assign", assigneeId: h.world().ownerY } }, TODAY)).toMatchObject({ ok: false, code: "VALIDATION" });
    expect(await actOnDeadline(h.db(), m, { ...base, action: { op: "assign", assigneeId: h.world().outsider } }, TODAY)).toMatchObject({ ok: false, code: "VALIDATION" });
    expect(await h.owner().deadlineAction.count({ where: { orgId: h.world().orgX, subjectKey: base.subjectKey } })).toBe(0);
    expect(await actOnDeadline(h.db(), m, { ...base, action: { op: "snooze", until: addDays(TODAY, 1) } }, TODAY)).toEqual({ ok: true, value: { version: 1 } });
    const item = (await list(m)).find((entry) => entry.policyId === policy.id);
    expect(item).toMatchObject({ status: "snoozed", snoozedUntil: addDays(TODAY, 1) });
  });

  it("refuses another tenant's subject and an advisor's act on a colleague's item", async () => {
    const policy = p.bNext ?? { id: "", periodEnd: "" };
    const subjectKey = `policy:${policy.id}:${policy.periodEnd}`;
    const before = await h.owner().deadlineAction.findFirst({ where: { orgId: h.world().orgX, subjectKey }, select: { version: true } });
    expect(await actOnDeadline(h.db(), h.actors().ownerY, { kind: "renewal_notice", subjectKey, version: null, action: { op: "done" } }, TODAY)).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await actOnDeadline(h.db(), h.actors().advisorA, { kind: "renewal_notice", subjectKey, version: before?.version ?? null, action: { op: "done" } }, TODAY)).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await actOnDeadline(h.db(), h.actors().ownerY, { kind: "statement_overdue", subjectKey: `insurer:${insurer}:2031-01`, version: null, action: { op: "done" } }, TODAY)).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await h.owner().deadlineAction.findFirst({ where: { orgId: h.world().orgX, subjectKey }, select: { version: true } })).toEqual(before);
    expect(await h.owner().deadlineAction.count({ where: { orgId: h.world().orgY } })).toBe(1);
  });
});

describe("deadlines grouping (04-screens §10)", () => {
  const item = (key: string, dueOn: string, status: DeadlineItemDto["status"] = "open", snoozedUntil: string | null = null) => ({ key, dueOn, status, snoozedUntil });

  it("orders by date then key, splits overdue / this week by day / next week / later, snoozed and done last", () => {
    const sections = groupDeadlines(
      [
        item("b", "2031-03-06"),
        item("a", "2031-03-06"),
        item("late", "2031-03-04"),
        item("sun", "2031-03-09"),
        item("mon", "2031-03-10"),
        item("later", "2031-03-17"),
        item("snoozed", "2031-03-06", "snoozed", "2031-03-12"),
        item("expired", "2031-03-07", "snoozed", "2031-03-05"),
        item("done", "2031-03-01", "done"),
        item("gone", "2031-03-06", "dismissed"),
      ],
      TODAY,
    );
    expect(sections.overdue.map((entry) => entry.key)).toEqual(["late"]);
    expect(sections.thisWeek).toEqual([
      { day: "2031-03-06", items: [item("a", "2031-03-06"), item("b", "2031-03-06")] },
      { day: "2031-03-07", items: [item("expired", "2031-03-07", "snoozed", "2031-03-05")] },
      { day: "2031-03-09", items: [item("sun", "2031-03-09")] },
    ]);
    expect(sections.nextWeek.map((entry) => entry.key)).toEqual(["mon"]);
    expect(sections.later.map((entry) => entry.key)).toEqual(["later"]);
    expect(sections.snoozed.map((entry) => entry.key)).toEqual(["snoozed"]);
    expect(sections.done.map((entry) => entry.key)).toEqual(["done"]);
    expect(sections.nearest?.key).toBe("mon");
  });
});

describe("deadline bugs", () => {
  it("QA-40: a renewal marked done last month does not come back as open and stays actionable", async () => {
    const w = h.world();
    const policy = await deadlinePolicy(h.owner(), w.orgX, { advisorId: w.advisorIdA, insurerId: insurer, sendBy: addDays(TODAY, 4) });
    const subjectKey = `policy:${policy.id}:${policy.periodEnd}`;
    // Done on 25 February; the window is still on the list on 5 March.
    await h.owner().deadlineAction.create({
      data: { orgId: w.orgX, kind: "renewal_notice", subjectKey, dueOn: new Date(`${addDays(TODAY, 4)}T00:00:00Z`), policyId: policy.id, advisorId: w.advisorIdA, status: "done", completedById: w.advisorX, completedAt: new Date("2031-02-25T10:00:00Z") },
    });
    const listed = (await list(h.actors().advisorA)).find((entry) => entry.policyId === policy.id);
    expect(listed?.status ?? "hidden").not.toBe("open");
    if (listed !== undefined) {
      // Whatever version the list shows must be the one that acts.
      expect(await actOnDeadline(h.db(), h.actors().advisorA, { kind: "renewal_notice", subjectKey, version: listed.version, action: { op: "reopen" } }, TODAY)).toMatchObject({ ok: true });
    }
  });

  it("QA-41: a manager assigns a colleague's renewal to an advisor, who then sees it and acts on it", async () => {
    const w = h.world();
    const policy = await deadlinePolicy(h.owner(), w.orgX, { advisorId: w.advisorIdB, insurerId: insurer, sendBy: addDays(TODAY, 6) });
    const subjectKey = `policy:${policy.id}:${policy.periodEnd}`;
    expect(await actOnDeadline(h.db(), h.actors().manager, { kind: "renewal_notice", subjectKey, version: null, action: { op: "assign", assigneeId: w.advisorX } }, TODAY)).toEqual({
      ok: true,
      value: { version: 1 },
    });
    // 04-screens §10 / architecture §6.2: advisors see their own book's and assigned items.
    const mine = await list(h.actors().advisorA, { mine: true });
    expect(mine.find((entry) => entry.policyId === policy.id)).toMatchObject({ assigneeId: w.advisorX, canAct: true });
    expect(await actOnDeadline(h.db(), h.actors().advisorA, { kind: "renewal_notice", subjectKey, version: 1, action: { op: "done" } }, TODAY)).toEqual({ ok: true, value: { version: 2 } });
  });

  it("QA-42: a context whose organisation is not visible gets an empty list or NOT_FOUND, not an exception", async () => {
    const forged = h.actors().forged;
    const listed = await listDeadlines(h.db(), forged, {}, TODAY).then(
      (dto) => ({ items: dto.items.length }),
      (error: unknown) => ({ thrown: String(error).slice(0, 80) }),
    );
    expect(listed).toEqual({ items: 0 });
    const acted = await actOnDeadline(h.db(), forged, { kind: "payout_due", subjectKey: "payout:2031-02", version: null, action: { op: "done" } }, TODAY).catch((error: unknown) => ({
      thrown: String(error).slice(0, 80),
    }));
    expect(acted).toEqual({ ok: false, code: "NOT_FOUND" });
  });

  it("QA-31: an advisor whose policy belongs to a colleague's client still gets their deadlines", async () => {
    const w = h.world();
    const policy = await deadlinePolicy(h.owner(), w.orgX, { advisorId: w.advisorIdB, clientAdvisorId: w.advisorIdA, insurerId: insurer, sendBy: addDays(TODAY, 9) });
    const outcome = await listDeadlines(h.db(), h.actors().advisorB, {}, TODAY).then(
      (dto) => ({ found: dto.items.some((entry) => entry.policyId === policy.id) }),
      (error: unknown) => ({ thrown: String(error).slice(0, 120) }),
    );
    expect(outcome).toEqual({ found: true });
    await h.owner().policy.delete({ where: { id: policy.id } });
  });
});
