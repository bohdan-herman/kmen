import { randomUUID } from "node:crypto";

import { beforeAll, describe, expect, it } from "vitest";

import type { InboxQuery } from "@/features/matching/schemas";
import { exportClaims } from "@/features/matching/server/claims";
import {
  assignExceptions,
  confirmSuggestedMatches,
  matchLineManually,
  reopenExceptions,
  resolveExceptions,
  snoozeExceptions,
} from "@/features/matching/server/decisions";
import { getExceptionDetail } from "@/features/matching/server/exception-detail";
import { getGroupPage, getInbox, GROUP_PAGE, GROUP_PREVIEW, type InboxDto, type InboxRowDto } from "@/features/matching/server/inbox";
import type { MemberContext } from "@/server/auth/context";
import type { Result } from "@/server/errors";

import { qaInsurer, qaPolicies, setupQaWorld, times } from "./support";
import { daysFromToday, type ExceptionTarget, qaExceptions, qaImport } from "./support-matching";

/**
 * Exceptions inbox (US-21…25, architecture §9.2, 04-screens §6): filters,
 * search, group counts against the rows, "show all" pages, roles and
 * tenants, and the counts the bulk decisions report against the rows they
 * really changed. Every describe block uses its own insurer and month.
 */

const h = setupQaWorld();

function unwrap<T>(result: Result<T>): T {
  if (!result.ok) {
    throw new Error(`expected ok, got ${result.code}`);
  }
  return result.value;
}

/** Every row of every group of an inbox, following each group's "show all" pages. */
async function allRows(member: MemberContext, query: InboxQuery & { period: string }): Promise<{ inbox: InboxDto; rows: InboxRowDto[] }> {
  const inbox = unwrap(await getInbox(h.db(), member, query));
  const rows: InboxRowDto[] = [];
  for (const group of inbox.groups) {
    rows.push(...group.rows);
    let after = group.nextAfter;
    while (after !== null) {
      const page = unwrap(await getGroupPage(h.db(), member, { ...query, orgId: member.orgId, groupKey: group.groupKey, after }));
      rows.push(...page.rows);
      after = page.nextAfter;
    }
  }
  return { inbox, rows };
}

function sortedIds(rows: readonly { id: string }[]): string[] {
  return rows.map((row) => row.id).toSorted();
}

/** An insurer and an import of `month` in org X (one filler line: an import is never empty). */
async function target(month: string): Promise<ExceptionTarget> {
  const w = h.world();
  const insurerId = await qaInsurer(h.owner(), w.orgX);
  const { importId } = await qaImport(h.owner(), w.orgX, w.managerX, insurerId, month, [{ number: "FILLER-1", amountMinor: 1n }]);
  return { orgId: w.orgX, insurerId, importId, month };
}

describe("inbox: filters, counts and roles", () => {
  const month = "2031-03";
  let t1: ExceptionTarget;
  let t2: ExceptionTarget;
  let e: Record<string, string>;

  beforeAll(async () => {
    const w = h.world();
    t1 = await target(month);
    t2 = await target(month);
    const [policyA = "", policyB = ""] = await qaPolicies(h.owner(), w.orgX, t1.insurerId, [{ advisorId: w.advisorIdA }, { advisorId: w.advisorIdB }]);
    const made1 = await qaExceptions(h.owner(), t1, [
      { kind: "missing_payment", policyId: policyA, advisorId: w.advisorIdA, expectedMinor: 10_000n },
      { kind: "missing_payment", policyId: policyB, advisorId: w.advisorIdB, expectedMinor: 20_000n },
      { kind: "amount_mismatch", policyId: policyA, advisorId: w.advisorIdA, deltaMinor: -500n, assigneeId: w.advisorBX },
      { kind: "duplicate_line", advisorId: null, assigneeId: w.managerX },
      { kind: "missing_payment", policyId: policyA, advisorId: w.advisorIdA, expectedMinor: 40_000n, snoozedUntil: daysFromToday(10) },
      { kind: "missing_payment", policyId: policyA, advisorId: w.advisorIdA, expectedMinor: 80_000n, snoozedUntil: daysFromToday(-3) },
      { kind: "missing_payment", policyId: policyA, advisorId: w.advisorIdA, status: "resolved", resolution: "written_off" },
    ]);
    const made2 = await qaExceptions(h.owner(), t2, [{ kind: "unknown_policy", advisorId: null }]);
    // The same insurer in another month must never leak into this month.
    const other = await qaImport(h.owner(), w.orgX, w.managerX, t1.insurerId, "2031-04", [{ number: "FILLER-2", amountMinor: 1n }]);
    const otherMonth = await qaExceptions(h.owner(), { ...t1, importId: other.importId, month: "2031-04" }, [{ kind: "missing_payment", policyId: policyA, advisorId: w.advisorIdA }]);
    e = {
      missA: made1[0] ?? "",
      missB: made1[1] ?? "",
      mismatchAssignedToB: made1[2] ?? "",
      duplicateAssignedToManager: made1[3] ?? "",
      snoozed: made1[4] ?? "",
      wokenUp: made1[5] ?? "",
      resolved: made1[6] ?? "",
      unknownI2: made2[0] ?? "",
      otherMonth: otherMonth[0] ?? "",
    };
  });

  it("the default inbox: open and awake rows of the period; counts equal the rows", async () => {
    const { inbox, rows } = await allRows(h.actors().manager, { period: month });
    const expected = [e.missA, e.missB, e.mismatchAssignedToB, e.duplicateAssignedToManager, e.wokenUp, e.unknownI2];
    expect(sortedIds(rows)).toEqual(expected.toSorted());
    expect(inbox.openCount).toBe(expected.length);
    expect(inbox.groups.reduce((sum, group) => sum + group.count, 0)).toBe(rows.length);
    expect(inbox.snoozedCount).toBe(1);
    expect(inbox.missingMinor).toBe(10_000 + 20_000 + 80_000);
    // Rule groups first, then the kinds in inbox order (missing → mismatch → … → duplicates).
    expect(inbox.groups.map((group) => group.kind)).toEqual(["missing_payment", "amount_mismatch", "unknown_policy", "duplicate_line"]);
  });

  it("snoozed=1 lists exactly the sleeping rows", async () => {
    const { rows } = await allRows(h.actors().manager, { period: month, snoozed: "1" });
    expect(sortedIds(rows)).toEqual([e.snoozed]);
  });

  it("insurer, kind, advisor and assignee filters each return exactly their rows, and combine", async () => {
    const w = h.world();
    const m = h.actors().manager;
    const ids = async (query: InboxQuery) => sortedIds((await allRows(m, { period: month, ...query })).rows);
    expect(await ids({ insurer: t2.insurerId })).toEqual([e.unknownI2]);
    expect(await ids({ kind: "missing_payment" })).toEqual([e.missA, e.missB, e.wokenUp].toSorted());
    expect(await ids({ advisor: w.advisorIdB })).toEqual([e.missB]);
    expect(await ids({ assignee: w.advisorBX })).toEqual([e.mismatchAssignedToB]);
    expect(await ids({ assignee: "me" })).toEqual([e.duplicateAssignedToManager]);
    expect(await ids({ assignee: "none" })).toEqual([e.missA, e.missB, e.wokenUp, e.unknownI2].toSorted());
    expect(await ids({ insurer: t1.insurerId, kind: "missing_payment", advisor: w.advisorIdA })).toEqual([e.missA, e.wokenUp].toSorted());
    expect(await ids({ period: "2031-04" })).toEqual([e.otherMonth]);
  });

  it("an advisor sees their own book plus what is assigned to them; counts follow", async () => {
    const asA = await allRows(h.actors().advisorA, { period: month });
    expect(sortedIds(asA.rows)).toEqual([e.missA, e.mismatchAssignedToB, e.wokenUp].toSorted());
    expect(asA.inbox.openCount).toBe(3);
    expect(asA.inbox.isManager).toBe(false);
    const asB = await allRows(h.actors().advisorB, { period: month });
    expect(sortedIds(asB.rows)).toEqual([e.missB, e.mismatchAssignedToB].toSorted());
    // Only the assigned row can be decided by the advisor.
    expect(asB.rows.find((row) => row.id === e.mismatchAssignedToB)?.canDecide).toBe(true);
    expect(asB.rows.find((row) => row.id === e.missB)?.canDecide).toBe(false);
  });

  it("another tenant and a forged context see nothing of org X", async () => {
    expect((await allRows(h.actors().ownerY, { period: month })).rows).toEqual([]);
    expect((await allRows(h.actors().forged, { period: month })).rows).toEqual([]);
    // A group page for org X asked by org Y's member is refused.
    expect(await getGroupPage(h.db(), h.actors().ownerY, { orgId: h.world().orgX, period: month, groupKey: "missing_payment", after: randomUUID() })).toEqual({ ok: false, code: "NOT_FOUND" });
  });

  it("exception detail: NOT_FOUND for a colleague's unassigned row, another tenant and a forged org", async () => {
    const a = h.actors();
    const w = h.world();
    expect(unwrap(await getExceptionDetail(h.db(), a.advisorB, { orgId: w.orgX, id: e.mismatchAssignedToB })).id).toBe(e.mismatchAssignedToB);
    expect(await getExceptionDetail(h.db(), a.advisorB, { orgId: w.orgX, id: e.missA })).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await getExceptionDetail(h.db(), a.ownerY, { orgId: w.orgY, id: e.missA })).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await getExceptionDetail(h.db(), a.ownerY, { orgId: w.orgX, id: e.missA })).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await getExceptionDetail(h.db(), a.manager, { orgId: w.orgX, id: "nope" })).toEqual({ ok: false, code: "VALIDATION" });
  });
});

describe("inbox: search", () => {
  const month = "2031-05";
  let rows: Record<string, string>;

  beforeAll(async () => {
    const w = h.world();
    const t = await target(month);
    const [stastna = ""] = await qaPolicies(h.owner(), w.orgX, t.insurerId, [{ advisorId: w.advisorIdA, clientName: "Šťastná Eva", policyNumber: "VL-2023-004512" }]);
    const imported = await qaImport(h.owner(), w.orgX, w.managerX, t.insurerId, month, [{ number: "LP-0099", amountMinor: 5_000n, clientName: "Dvořák Pavel" }]);
    const made = await qaExceptions(h.owner(), { ...t, importId: imported.importId }, [
      { kind: "unknown_policy", lineId: imported.lineIds[0] ?? null },
      { kind: "missing_payment", policyId: stastna, advisorId: w.advisorIdA, expectedMinor: 1_000n },
    ]);
    rows = { dvorakLine: made[0] ?? "", stastnaPolicy: made[1] ?? "" };
  });

  async function search(q: string): Promise<string[]> {
    return sortedIds((await allRows(h.actors().manager, { period: month, q })).rows);
  }

  it("finds by the exact name, in any case, and by a part of the policy number", async () => {
    expect(await search("Dvořák")).toEqual([rows.dvorakLine]);
    expect(await search("DVOŘÁK")).toEqual([rows.dvorakLine]);
    expect(await search("Šťastná")).toEqual([rows.stastnaPolicy]);
    expect(await search("004512")).toEqual([rows.stastnaPolicy]);
    expect(await search("lp-0099")).toEqual([rows.dvorakLine]);
    expect(await search("Nikdo")).toEqual([]);
  });

  it("QA-10: finds Czech names typed without diacritics (\"dvorak\", \"stastna\")", async () => {
    expect(await search("dvorak")).toEqual([rows.dvorakLine]);
    expect(await search("stastna")).toEqual([rows.stastnaPolicy]);
  });

  it("QA-13: treats LIKE metacharacters in the search literally (\"%\" and \"_\" match nothing here)", async () => {
    expect(await search("%")).toEqual([]);
    expect(await search("_")).toEqual([]);
  });
});

describe("inbox: \"show all\" pages of a large group", () => {
  const month = "2031-06";

  it("preview + pages return every row once, and rows inserted between pages are neither lost nor repeated", async () => {
    const w = h.world();
    const t = await target(month);
    const [policy = ""] = await qaPolicies(h.owner(), w.orgX, t.insurerId, [{ advisorId: w.advisorIdA }]);
    const created = await qaExceptions(h.owner(), t, times(215, () => ({ kind: "missing_payment" as const, policyId: policy, advisorId: w.advisorIdA, expectedMinor: 100n })));
    const m = h.actors().manager;
    const inbox = unwrap(await getInbox(h.db(), m, { period: month }));
    const group = inbox.groups.find((item) => item.groupKey === "missing_payment");
    expect(group?.count).toBe(215);
    expect(group?.rows).toHaveLength(GROUP_PREVIEW);
    const first = unwrap(await getGroupPage(h.db(), m, { orgId: w.orgX, period: month, groupKey: "missing_payment", after: group?.nextAfter }));
    expect(first.rows).toHaveLength(GROUP_PAGE);
    // Two more exceptions arrive (matching still running) before the last page.
    const late = await qaExceptions(h.owner(), t, times(2, () => ({ kind: "missing_payment" as const, policyId: policy, advisorId: w.advisorIdA, expectedMinor: 100n })));
    const second = unwrap(await getGroupPage(h.db(), m, { orgId: w.orgX, period: month, groupKey: "missing_payment", after: first.nextAfter }));
    expect(second.nextAfter).toBeNull();
    const seen = [...(group?.rows ?? []), ...first.rows, ...second.rows].map((row) => row.id);
    expect(new Set(seen).size).toBe(seen.length);
    expect(seen.toSorted()).toEqual([...created, ...late].toSorted());
    // The order within a group is stable: id ascending across the preview and the pages.
    expect(seen).toEqual(seen.toSorted());
  });

  it("groups of the same kind are ordered by their key; a rule group comes first", async () => {
    const w = h.world();
    const t = await target("2031-07");
    await qaExceptions(h.owner(), t, [
      { kind: "unknown_policy", groupKey: "unknown_policy:ZZZ:shape:9999" },
      { kind: "unknown_policy", groupKey: "unknown_policy:AAA:shape:9999" },
      { kind: "unknown_policy", groupKey: `unknown_policy:rule:${t.insurerId}:strip_prefix:LP-` },
      { kind: "missing_payment", advisorId: w.advisorIdA },
    ]);
    const inbox = unwrap(await getInbox(h.db(), h.actors().manager, { period: "2031-07" }));
    expect(inbox.groups.map((group) => group.groupKey)).toEqual([
      `unknown_policy:rule:${t.insurerId}:strip_prefix:LP-`,
      "missing_payment",
      "unknown_policy:AAA:shape:9999",
      "unknown_policy:ZZZ:shape:9999",
    ]);
  });
});

describe("inbox: bulk decisions report exactly what changed", () => {
  it("resolve: stale versions and other tenants' ids come back as conflicts; duplicates count once", async () => {
    const w = h.world();
    const t = await target("2031-08");
    const ids = await qaExceptions(h.owner(), t, times(5, () => ({ kind: "missing_payment" as const, advisorId: w.advisorIdA })));
    const [a = "", b = "", c = "", d = "", stale = ""] = ids;
    await h.owner().exception.update({ where: { id: stale }, data: { version: 2 } });
    const foreign = h.seed().exceptions.y;
    const outcome = unwrap(
      await resolveExceptions(h.db(), h.actors().manager, {
        orgId: w.orgX,
        resolution: "claim_raised",
        items: [
          { id: a, version: 1 },
          { id: b, version: 1 },
          { id: c, version: 1 },
          { id: d, version: 1 },
          { id: a, version: 1 },
          { id: stale, version: 1 },
          { id: foreign, version: 1 },
        ],
      }),
    );
    expect(outcome.updated.map((row) => row.id).toSorted()).toEqual([a, b, c, d].toSorted());
    expect(outcome.updated.every((row) => row.version === 2)).toBe(true);
    expect(outcome.conflicts).toEqual(
      expect.arrayContaining([
        { id: stale, current: { status: "open", version: 2, changedBy: null } },
        { id: foreign, current: null },
      ]),
    );
    expect(outcome.conflicts).toHaveLength(2);
    expect(await h.owner().exception.count({ where: { id: { in: ids }, status: "resolved", resolution: "claim_raised" } })).toBe(4);
    expect(await h.owner().exception.findUnique({ where: { id: foreign }, select: { status: true } })).toEqual({ status: "open" });
    // The inbox count drops by exactly the rows resolved.
    expect(unwrap(await getInbox(h.db(), h.actors().manager, { period: "2031-08", insurer: t.insurerId })).openCount).toBe(1);
    // Undo by the same manager reopens; another manager's undo is a conflict.
    const byOwner = unwrap(await reopenExceptions(h.db(), h.actors().owner, { orgId: w.orgX, items: [{ id: a, version: 2 }] }));
    expect(byOwner.updated).toEqual([]);
    expect(byOwner.conflicts).toHaveLength(1);
    const undo = unwrap(await reopenExceptions(h.db(), h.actors().manager, { orgId: w.orgX, items: [{ id: a, version: 2 }, { id: b, version: 2 }] }));
    expect(undo.updated).toHaveLength(2);
    expect(await h.owner().exception.count({ where: { id: { in: ids }, status: "open" } })).toBe(3);
  });

  it("an advisor resolves only rows assigned to them; refused rows are conflicts and stay open", async () => {
    const w = h.world();
    const t = await target("2031-09");
    const [own = "", assigned = ""] = await qaExceptions(h.owner(), t, [
      { kind: "missing_payment", advisorId: w.advisorIdA },
      { kind: "missing_payment", advisorId: w.advisorIdB, assigneeId: w.advisorX },
    ]);
    const outcome = unwrap(
      await resolveExceptions(h.db(), h.actors().advisorA, {
        orgId: w.orgX,
        resolution: "not_an_issue",
        items: [
          { id: own, version: 1 },
          { id: assigned, version: 1 },
        ],
      }),
    );
    expect(outcome.updated.map((row) => row.id)).toEqual([assigned]);
    expect(outcome.conflicts.map((row) => row.id)).toEqual([own]);
    expect(await h.owner().exception.findUnique({ where: { id: own }, select: { status: true } })).toEqual({ status: "open" });
  });

  it("refuses more than 1,000 items and a note over 500 characters", async () => {
    const w = h.world();
    const items = times(1001, () => ({ id: randomUUID(), version: 1 }));
    expect(await resolveExceptions(h.db(), h.actors().manager, { orgId: w.orgX, resolution: "written_off", items })).toEqual({ ok: false, code: "VALIDATION" });
    expect(await assignExceptions(h.db(), h.actors().manager, { orgId: w.orgX, ids: items.map((item) => item.id), assigneeId: null })).toEqual({ ok: false, code: "VALIDATION" });
    expect(
      await resolveExceptions(h.db(), h.actors().manager, { orgId: w.orgX, resolution: "written_off", items: [{ id: randomUUID(), version: 1 }], note: "x".repeat(501) }),
    ).toEqual({ ok: false, code: "VALIDATION" });
  });

  it("assign: only open rows of the organisation change; the assignee must be a member; advisors cannot assign", async () => {
    const w = h.world();
    const t = await target("2031-10");
    const [open1 = "", open2 = "", done = ""] = await qaExceptions(h.owner(), t, [
      { kind: "missing_payment", advisorId: w.advisorIdA },
      { kind: "missing_payment", advisorId: w.advisorIdA },
      { kind: "missing_payment", advisorId: w.advisorIdA, status: "resolved", resolution: "written_off" },
    ]);
    const foreign = h.seed().exceptions.y;
    const updated = unwrap(await assignExceptions(h.db(), h.actors().manager, { orgId: w.orgX, ids: [open1, open2, open2, done, foreign], assigneeId: w.advisorBX }));
    expect(updated.map((row) => row.id).toSorted()).toEqual([open1, open2].toSorted());
    expect(await h.owner().exception.count({ where: { id: { in: [open1, open2] }, assigneeId: w.advisorBX } })).toBe(2);
    expect(await h.owner().exception.findUnique({ where: { id: foreign }, select: { assigneeId: true } })).toEqual({ assigneeId: null });
    expect(await assignExceptions(h.db(), h.actors().manager, { orgId: w.orgX, ids: [open1], assigneeId: w.ownerY })).toMatchObject({ ok: false, code: "VALIDATION" });
    expect(await assignExceptions(h.db(), h.actors().advisorA, { orgId: w.orgX, ids: [open1], assigneeId: w.advisorX })).toEqual({ ok: false, code: "NOT_FOUND" });
    // The assignee (advisor B) now sees both rows although they are advisor A's book.
    const asB = await allRows(h.actors().advisorB, { period: "2031-10", assignee: "me" });
    expect(sortedIds(asB.rows)).toEqual([open1, open2].toSorted());
    // Unassign.
    expect(unwrap(await assignExceptions(h.db(), h.actors().manager, { orgId: w.orgX, ids: [open1], assigneeId: null }))).toHaveLength(1);
  });

  it("snooze: hides rows until the day, wakes them with null, and refuses out-of-range days", async () => {
    const w = h.world();
    const month = "2031-11";
    const t = await target(month);
    const ids = await qaExceptions(h.owner(), t, times(3, () => ({ kind: "missing_payment" as const, advisorId: w.advisorIdA })));
    const m = h.actors().manager;
    expect(unwrap(await snoozeExceptions(h.db(), m, { orgId: w.orgX, ids: ids.slice(0, 2), until: daysFromToday(7) }))).toHaveLength(2);
    const inbox = unwrap(await getInbox(h.db(), m, { period: month, insurer: t.insurerId }));
    expect(inbox.openCount).toBe(1);
    expect(inbox.snoozedCount).toBe(2);
    expect(unwrap(await snoozeExceptions(h.db(), m, { orgId: w.orgX, ids: [ids[0] ?? ""], until: null }))).toHaveLength(1);
    expect(unwrap(await getInbox(h.db(), m, { period: month, insurer: t.insurerId })).openCount).toBe(2);
    expect(await snoozeExceptions(h.db(), m, { orgId: w.orgX, ids, until: daysFromToday(0) })).toMatchObject({ ok: false, code: "VALIDATION" });
    expect(await snoozeExceptions(h.db(), m, { orgId: w.orgX, ids, until: daysFromToday(91) })).toMatchObject({ ok: false, code: "VALIDATION" });
    expect(await snoozeExceptions(h.db(), h.actors().advisorA, { orgId: w.orgX, ids, until: daysFromToday(7) })).toEqual({ ok: false, code: "NOT_FOUND" });
  });

  it("confirm suggestions: only open suggested matches with a candidate change; lines become fuzzy_confirmed", async () => {
    const w = h.world();
    const month = "2031-12";
    const t = await target(month);
    const [policy = ""] = await qaPolicies(h.owner(), w.orgX, t.insurerId, [{ advisorId: w.advisorIdA }]);
    const imported = await qaImport(h.owner(), w.orgX, w.managerX, t.insurerId, month, [
      { number: "S-1", amountMinor: 100n },
      { number: "S-2", amountMinor: 100n },
      { number: "S-3", amountMinor: 100n },
    ]);
    const tt = { ...t, importId: imported.importId };
    const [good = "", noCandidate = "", otherKind = ""] = await qaExceptions(h.owner(), tt, [
      { kind: "suggested_match", lineId: imported.lineIds[0] ?? null, policyId: policy, advisorId: w.advisorIdA },
      { kind: "suggested_match", lineId: imported.lineIds[1] ?? null, policyId: null },
      { kind: "unknown_policy", lineId: imported.lineIds[2] ?? null },
    ]);
    const updated = unwrap(await confirmSuggestedMatches(h.db(), h.actors().manager, { orgId: w.orgX, ids: [good, noCandidate, otherKind, h.seed().exceptions.y] }));
    expect(updated.map((row) => row.id)).toEqual([good]);
    expect(await h.owner().statementLine.findUnique({ where: { id: imported.lineIds[0] ?? "" }, select: { matchStatus: true, matchMethod: true, policyId: true } })).toEqual({
      matchStatus: "matched",
      matchMethod: "fuzzy_confirmed",
      policyId: policy,
    });
    expect(await h.owner().statementLine.count({ where: { id: { in: imported.lineIds.slice(1) }, matchMethod: "fuzzy_confirmed" } })).toBe(0);
    expect(await confirmSuggestedMatches(h.db(), h.actors().advisorA, { orgId: w.orgX, ids: [good] })).toEqual({ ok: false, code: "NOT_FOUND" });
  });

  it("manual match: same insurer only, never another tenant's policy, managers only", async () => {
    const w = h.world();
    const month = "2032-01";
    const t = await target(month);
    const other = await qaInsurer(h.owner(), w.orgX);
    const [own = ""] = await qaPolicies(h.owner(), w.orgX, t.insurerId, [{ advisorId: w.advisorIdB }]);
    const [elsewhere = ""] = await qaPolicies(h.owner(), w.orgX, other, [{ advisorId: w.advisorIdB }]);
    const imported = await qaImport(h.owner(), w.orgX, w.managerX, t.insurerId, month, [{ number: "M-1", amountMinor: 100n }]);
    const [exception = ""] = await qaExceptions(h.owner(), { ...t, importId: imported.importId }, [{ kind: "unknown_policy", lineId: imported.lineIds[0] ?? null }]);
    const m = h.actors().manager;
    expect(await matchLineManually(h.db(), m, { orgId: w.orgX, exceptionId: exception, policyId: elsewhere })).toMatchObject({ ok: false, code: "VALIDATION" });
    expect(await matchLineManually(h.db(), m, { orgId: w.orgX, exceptionId: exception, policyId: h.seed().policies.y })).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await matchLineManually(h.db(), h.actors().advisorB, { orgId: w.orgX, exceptionId: exception, policyId: own })).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(unwrap(await matchLineManually(h.db(), m, { orgId: w.orgX, exceptionId: exception, policyId: own }))).toEqual({ id: exception, version: 2 });
    // The line now belongs to advisor B's book, so B sees it.
    expect(await h.owner().statementLine.findUnique({ where: { id: imported.lineIds[0] ?? "" }, select: { advisorId: true, matchMethod: true } })).toEqual({ advisorId: w.advisorIdB, matchMethod: "manual" });
    // A second attempt on the resolved exception is NOT_FOUND, not a double match.
    expect(await matchLineManually(h.db(), m, { orgId: w.orgX, exceptionId: exception, policyId: own })).toEqual({ ok: false, code: "NOT_FOUND" });
  });
});

describe("inbox: a policy whose client belongs to another advisor", () => {
  it("QA-12: the advisor's inbox loads for an exception on their policy of a colleague's client", async () => {
    const w = h.world();
    const month = "2032-02";
    const t = await target(month);
    const [policy = ""] = await qaPolicies(h.owner(), w.orgX, t.insurerId, [{ advisorId: w.advisorIdB, clientAdvisorId: w.advisorIdA }]);
    const [id = ""] = await qaExceptions(h.owner(), t, [{ kind: "missing_payment", policyId: policy, advisorId: w.advisorIdB, expectedMinor: 1_000n }]);
    const inbox = await getInbox(h.db(), h.actors().advisorB, { period: month }).catch((error: unknown) => ({ thrown: String(error) }));
    expect(inbox).toMatchObject({ ok: true });
    expect("ok" in inbox && inbox.ok && inbox.value.groups.flatMap((group) => group.rows.map((row) => row.id))).toEqual([id]);
  });
});

describe("claim list CSV", () => {
  it("contains exactly the period's claim_raised rows of the insurer, formula-safe", async () => {
    const w = h.world();
    const month = "2032-03";
    const t = await target(month);
    const other = await target(month);
    const [policy = ""] = await qaPolicies(h.owner(), w.orgX, t.insurerId, [{ advisorId: w.advisorIdA, clientName: "@SUM(A1:A9)", policyNumber: "CL-1" }]);
    const imported = await qaImport(h.owner(), w.orgX, w.managerX, t.insurerId, month, [{ number: "-2+3", amountMinor: 100n, clientName: "Dvořák Pavel" }]);
    const tt = { ...t, importId: imported.importId };
    await qaExceptions(h.owner(), tt, [
      { kind: "missing_payment", policyId: policy, advisorId: w.advisorIdA, expectedMinor: 31_840n, status: "resolved", resolution: "claim_raised" },
      { kind: "amount_mismatch", lineId: imported.lineIds[0] ?? null, expectedMinor: 200n, actualMinor: 100n, deltaMinor: -100n, status: "resolved", resolution: "claim_raised", note: "=HYPERLINK(1)" },
      { kind: "missing_payment", policyId: policy, advisorId: w.advisorIdA, status: "resolved", resolution: "written_off" },
      { kind: "missing_payment", policyId: policy, advisorId: w.advisorIdA },
    ]);
    await qaExceptions(h.owner(), other, [{ kind: "missing_payment", status: "resolved", resolution: "claim_raised" }]);
    const csv = unwrap(await exportClaims(h.db(), h.actors().manager, { orgId: w.orgX, insurerId: t.insurerId, period: month }));
    expect(csv.rows).toBe(2);
    const lines = csv.body.replace(/^﻿/, "").split("\r\n").filter((line) => line !== "");
    expect(lines).toHaveLength(3);
    const body = lines.slice(1).join("\n");
    expect(body).toContain(`"'@SUM(A1:A9)"`);
    expect(body).toContain(`"'-2+3"`);
    expect(body).toContain(`"'=HYPERLINK(1)"`);
    // The inbox announces the same count for the export button.
    const inbox = unwrap(await getInbox(h.db(), h.actors().manager, { period: month }));
    expect(inbox.claims.find((claim) => claim.insurerId === t.insurerId)?.count).toBe(2);
    expect(await exportClaims(h.db(), h.actors().ownerY, { orgId: w.orgY, insurerId: t.insurerId, period: month })).toEqual({ ok: false, code: "NOT_FOUND" });
  });
});
