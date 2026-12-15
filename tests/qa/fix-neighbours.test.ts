import { randomUUID } from "node:crypto";

import { describe, expect, it } from "vitest";

import { BOOK_SORTS, type BookFilter, DEFAULT_BOOK_FILTER } from "@/features/book/schemas";
import { bulkAssignAdvisor } from "@/features/book/server/policies";
import { type BookPageDto, listPolicies, type PolicyRowDto } from "@/features/book/server/query";
import { listClients } from "@/features/clients/server/clients";
import { actOnDeadline, listDeadlines } from "@/features/deadlines/server/deadlines";
import { addDays } from "@/features/legal/dates";
import { getExceptionDetail } from "@/features/matching/server/exception-detail";
import { getInbox } from "@/features/matching/server/inbox";
import { listMembers } from "@/features/orgs/server/members";
import { createInvitation, revokeInvitation } from "@/features/orgs/server/invitations";
import { advisorOverview, managerOverview } from "@/features/overview/server/overview";
import type { MemberContext } from "@/server/auth/context";
import type { Result } from "@/server/errors";

import { CURSOR_SECRET, qaInsurer, qaPolicies, setupQaWorld, TODAY, times } from "./support";
import { deadlinePolicy } from "./support-ledger";
import { qaExceptions, qaImport } from "./support-matching";
import { dropOrg, qaOrg } from "./support-orgs";

/**
 * Re-run after the fix pass: each fixed QA-nn checked beyond the single test
 * that pinned it — the neighbouring sorts, filters, kinds, roles and inputs
 * the same fix should cover. Findings here get new QA numbers.
 */

const h = setupQaWorld();
const deps = { cursorSecret: CURSOR_SECRET, today: TODAY };
const APP_URL = "https://kmen.example.dev";
/** Deadlines "today": a Wednesday far from the fixtures of the other files. */
const DL_TODAY = "2033-03-09";

function unwrap<T>(result: Result<T>): T {
  if (!result.ok) {
    throw new Error(`expected ok, got ${result.code}`);
  }
  return result.value;
}

async function allPages(member: MemberContext, filter: BookFilter): Promise<PolicyRowDto[]> {
  const rows: PolicyRowDto[] = [];
  let cursor: string | null = null;
  let pages = 0;
  do {
    const page: BookPageDto = unwrap(await listPolicies(h.db(), member, filter, cursor, deps));
    rows.push(...page.rows);
    cursor = page.nextCursor;
    pages += 1;
  } while (cursor !== null && pages < 50);
  return rows;
}

describe("QA-01 / QA-02 neighbours: book keyset after the fixes", () => {
  it("after one bulk assignment, every sort in both directions pages 150 rows exactly once", async () => {
    const insurer = await qaInsurer(h.owner(), h.world().orgX);
    const created = await qaPolicies(h.owner(), h.world().orgX, insurer, times(150, () => ({ advisorId: h.world().advisorIdA, premiumMinor: 50_000n, noticeDeadline: null })));
    unwrap(await bulkAssignAdvisor(h.db(), h.actors().manager, { policyIds: created, advisorId: h.world().advisorIdB }));
    for (const sort of BOOK_SORTS) {
      for (const dir of ["asc", "desc"] as const) {
        const rows = await allPages(h.actors().manager, { ...DEFAULT_BOOK_FILTER, insurer: [insurer], sort, dir });
        expect({ sort, dir, rows: rows.length, unique: new Set(rows.map((row) => row.id)).size }).toEqual({ sort, dir, rows: 150, unique: 150 });
      }
    }
    // The advisor who now holds them pages the same 150.
    expect(new Set((await allPages(h.actors().advisorB, { ...DEFAULT_BOOK_FILTER, insurer: [insurer] })).map((row) => row.id)).size).toBe(150);
  });

  it("a large filter (20 insurers, every advisor, a search) still pages; a cursor never serves another filter or sort", async () => {
    const insurers: string[] = [];
    for (let index = 0; index < 20; index += 1) {
      insurers.push(await qaInsurer(h.owner(), h.world().orgX));
    }
    const w = h.world();
    await qaPolicies(h.owner(), w.orgX, insurers[0] ?? "", times(140, () => ({ advisorId: w.advisorIdA, clientName: "Velkofiltr Žofie" })));
    const filter: BookFilter = { ...DEFAULT_BOOK_FILTER, insurer: insurers, advisor: [w.advisorIdA, w.advisorIdB, w.houseX], q: "velkofiltr" };
    const rows = await allPages(h.actors().manager, filter);
    expect(rows).toHaveLength(140);
    const first = unwrap(await listPolicies(h.db(), h.actors().manager, filter, null, deps));
    expect(first.nextCursor).not.toBeNull();
    expect(await listPolicies(h.db(), h.actors().manager, { ...filter, insurer: insurers.slice(0, 19) }, first.nextCursor, deps)).toMatchObject({ ok: false, code: "VALIDATION" });
    expect(await listPolicies(h.db(), h.actors().manager, { ...filter, sort: "premium" }, first.nextCursor, deps)).toMatchObject({ ok: false, code: "VALIDATION" });
    expect(await listPolicies(h.db(), h.actors().manager, { ...filter, q: "velkofiltr z" }, first.nextCursor, deps)).toMatchObject({ ok: false, code: "VALIDATION" });
    expect(await listPolicies(h.db(), h.actors().ownerY, filter, first.nextCursor, deps)).toMatchObject({ ok: false, code: "VALIDATION" });
  });
});

describe("QA-05 / QA-13 / QA-10 neighbours: literal and folded search everywhere", () => {
  it("`%`, `_` and `\\` are literal in the book, client and inbox searches", async () => {
    const w = h.world();
    const insurer = await qaInsurer(h.owner(), w.orgX);
    const [percent = "", plain = ""] = await qaPolicies(h.owner(), w.orgX, insurer, [
      { advisorId: w.advisorIdA, clientName: "100% Servis s.r.o." },
      { advisorId: w.advisorIdA, clientName: "1000 Servis s.r.o." },
    ]);
    const book = async (q: string) => unwrap(await listPolicies(h.db(), h.actors().manager, { ...DEFAULT_BOOK_FILTER, insurer: [insurer], q }, null, deps)).rows.map((row) => row.id);
    expect(await book("100%")).toEqual([percent]);
    expect(await book("10_0")).toEqual([]);
    // The book search starts at two characters (a single one lists everything, by design).
    expect(await book("\\\\")).toEqual([]);
    expect(await book("100\\%")).toEqual([]);
    expect(plain).not.toBe("");
    const clients = async (q: string) => unwrap(await listClients(h.db(), h.actors().manager, q, null, CURSOR_SECRET)).rows.map((row) => row.name);
    expect(await clients("100%")).toEqual(["100% Servis s.r.o."]);
    expect(await clients("\\\\")).toEqual([]);
    const month = "2033-01";
    const { importId, lineIds } = await qaImport(h.owner(), w.orgX, w.managerX, insurer, month, [{ number: "LIT-1", amountMinor: 1n, clientName: "50_50 Agentura" }]);
    await qaExceptions(h.owner(), { orgId: w.orgX, insurerId: insurer, importId, month }, [{ kind: "unknown_policy", lineId: lineIds[0] ?? null }]);
    const inbox = async (q: string) => unwrap(await getInbox(h.db(), h.actors().manager, { period: month, insurer, q })).openCount;
    expect(await inbox("50_50")).toBe(1);
    expect(await inbox("50%")).toBe(0);
    expect(await inbox("\\")).toBe(0);
  });

  it("the inbox finds a missing payment by its policy's client name without diacritics, in any case", async () => {
    const w = h.world();
    const month = "2033-02";
    const insurer = await qaInsurer(h.owner(), w.orgX);
    const [policy = ""] = await qaPolicies(h.owner(), w.orgX, insurer, [{ advisorId: w.advisorIdA, clientName: "Řezníčková Žofie" }]);
    const { importId } = await qaImport(h.owner(), w.orgX, w.managerX, insurer, month, [{ number: "FILL-1", amountMinor: 1n }]);
    await qaExceptions(h.owner(), { orgId: w.orgX, insurerId: insurer, importId, month }, [{ kind: "missing_payment", policyId: policy, advisorId: w.advisorIdA, expectedMinor: 10_00n }]);
    for (const q of ["reznickova", "ŘEZNÍČKOVÁ", "zofie", "Rezn"]) {
      expect({ q, count: unwrap(await getInbox(h.db(), h.actors().manager, { period: month, insurer, q })).openCount }).toEqual({ q, count: 1 });
    }
    // The advisor whose book it is finds it the same way; a colleague does not.
    expect(unwrap(await getInbox(h.db(), h.actors().advisorA, { period: month, q: "reznickova" })).openCount).toBe(1);
    expect(unwrap(await getInbox(h.db(), h.actors().advisorB, { period: month, q: "reznickova" })).openCount).toBe(0);
  });
});

describe("QA-12 neighbour: the exception detail of a policy of a colleague's client", () => {
  it("opens for the advisor who holds the policy, with the client's name; not for the colleague or another tenant", async () => {
    const w = h.world();
    const month = "2033-03";
    const insurer = await qaInsurer(h.owner(), w.orgX);
    const [policy = ""] = await qaPolicies(h.owner(), w.orgX, insurer, [{ advisorId: w.advisorIdB, clientAdvisorId: w.advisorIdA, clientName: "Cizí Klientka" }]);
    const { importId } = await qaImport(h.owner(), w.orgX, w.managerX, insurer, month, [{ number: "FILL-2", amountMinor: 1n }]);
    const [id = ""] = await qaExceptions(h.owner(), { orgId: w.orgX, insurerId: insurer, importId, month }, [{ kind: "missing_payment", policyId: policy, advisorId: w.advisorIdB, expectedMinor: 5_00n }]);
    const detail = await getExceptionDetail(h.db(), h.actors().advisorB, { orgId: w.orgX, id }).catch((error: unknown) => ({ thrown: String(error).slice(0, 120) }));
    expect(detail).toMatchObject({ ok: true });
    expect(JSON.stringify(detail)).toContain("Cizí Klientka");
    expect(await getExceptionDetail(h.db(), h.actors().advisorA, { orgId: w.orgX, id })).toMatchObject({ ok: false, code: "NOT_FOUND" });
    expect(await getExceptionDetail(h.db(), h.actors().ownerY, { orgId: w.orgY, id })).toMatchObject({ ok: false, code: "NOT_FOUND" });
  });
});

describe("QA-31 / QA-40 / QA-41 neighbours: other deadline kinds", () => {
  it("a clawback expectation of B's ended policy of A's client is B's; assigned to A, A sees and closes it", async () => {
    const w = h.world();
    const insurer = await qaInsurer(h.owner(), w.orgX);
    const ended = addDays(DL_TODAY, -10);
    const policy = await deadlinePolicy(h.owner(), w.orgX, { advisorId: w.advisorIdB, clientAdvisorId: w.advisorIdA, insurerId: insurer, endedOn: ended });
    const subjectKey = `clawback:${policy.id}:${ended}`;
    const ofB = (await listDeadlines(h.db(), h.actors().advisorB, {}, DL_TODAY)).items.find((item) => item.subjectKey === subjectKey);
    expect(ofB).toMatchObject({ kind: "clawback_expected", canAct: true });
    expect((await listDeadlines(h.db(), h.actors().advisorA, {}, DL_TODAY)).items.some((item) => item.subjectKey === subjectKey)).toBe(false);
    unwrap(await actOnDeadline(h.db(), h.actors().manager, { kind: "clawback_expected", subjectKey, version: null, action: { op: "assign", assigneeId: w.advisorX } }, DL_TODAY));
    const ofA = (await listDeadlines(h.db(), h.actors().advisorA, { mine: true }, DL_TODAY)).items.find((item) => item.subjectKey === subjectKey);
    expect(ofA).toMatchObject({ canAct: true, assigneeId: w.advisorX, version: 1 });
    expect(await actOnDeadline(h.db(), h.actors().advisorA, { kind: "clawback_expected", subjectKey, version: 1, action: { op: "done" } }, DL_TODAY)).toEqual({ ok: true, value: { version: 2 } });
  });

  it("a statement or clawback item done in an earlier month stays off the list too", async () => {
    const w = h.world();
    const insurer = await qaInsurer(h.owner(), w.orgX);
    await h.owner().insurer.update({ where: { id: insurer }, data: { createdAt: new Date("2032-06-01T00:00:00Z") } });
    const ended = addDays(DL_TODAY, -12);
    const policy = await deadlinePolicy(h.owner(), w.orgX, { advisorId: w.advisorIdA, insurerId: insurer, endedOn: ended });
    const before = (await listDeadlines(h.db(), h.actors().manager, {}, DL_TODAY)).items;
    const statement = before.find((item) => item.kind === "statement_overdue" && item.subjectKey.startsWith(`insurer:${insurer}:`));
    const clawback = before.find((item) => item.subjectKey === `clawback:${policy.id}:${ended}`);
    expect(statement).toBeDefined();
    expect(clawback).toBeDefined();
    const doneLastMonth = new Date(`${addDays(DL_TODAY, -14)}T10:00:00Z`);
    for (const item of [statement, clawback]) {
      await h.owner().deadlineAction.create({
        data: {
          orgId: w.orgX,
          kind: item?.kind ?? "statement_overdue",
          subjectKey: item?.subjectKey ?? "",
          dueOn: new Date(`${item?.dueOn ?? DL_TODAY}T00:00:00Z`),
          policyId: item?.policyId ?? null,
          insurerId: item?.kind === "statement_overdue" ? insurer : null,
          advisorId: item?.advisorId ?? null,
          status: "done",
          completedById: w.managerX,
          completedAt: doneLastMonth,
        },
      });
    }
    const after = (await listDeadlines(h.db(), h.actors().manager, {}, DL_TODAY)).items.map((item) => item.key);
    expect(after).not.toContain(statement?.key);
    expect(after).not.toContain(clawback?.key);
  });
});

describe("QA-42 neighbour: the overview for a context whose organisation is not visible", () => {
  it("answers empty blocks, never an exception", async () => {
    const forged = h.actors().forged;
    const manager = await managerOverview(h.db(), forged, DL_TODAY).catch((error: unknown) => ({ thrown: String(error).slice(0, 120) }));
    expect(manager).toMatchObject({ view: "manager" });
    expect("deadlines" in manager && manager.deadlines?.count).toBe(0);
    const advisor = await advisorOverview(h.db(), { ...forged, role: "advisor" }, DL_TODAY).catch((error: unknown) => ({ thrown: String(error).slice(0, 120) }));
    expect(advisor).toMatchObject({ view: "advisor", openExceptions: 0 });
  });
});

describe("QA-50 neighbours: revoking an invitation bound to an existing identity", () => {
  it("keeps an identity that holds a book active and offered", async () => {
    const org = await qaOrg(h.owner());
    try {
      const identity = await h.owner().advisor.create({ data: { orgId: org.orgId, displayName: "Odcházející Poradce" } });
      const insurer = await qaInsurer(h.owner(), org.orgId);
      await qaPolicies(h.owner(), org.orgId, insurer, [{ advisorId: identity.id }]);
      const created = unwrap(await createInvitation(h.db(), org.owner.ctx, { role: "advisor", advisorId: identity.id }, APP_URL));
      unwrap(await revokeInvitation(h.db(), org.owner.ctx, { invitationId: created.invitationId }));
      expect(await h.owner().advisor.findUniqueOrThrow({ where: { id: identity.id }, select: { active: true } })).toEqual({ active: true });
    } finally {
      await dropOrg(h.owner(), org);
    }
  });

  it("QA-54: keeps an identity with payout history active (splits, statement lines), so it stays offered for re-invitation and adjustments", async () => {
    const org = await qaOrg(h.owner());
    try {
      // A departed advisor: the book was handed over, the commission history stays.
      const identity = await h.owner().advisor.create({ data: { orgId: org.orgId, displayName: "Bývalá Poradkyně" } });
      await h.owner().advisorSplit.create({ data: { orgId: org.orgId, advisorId: identity.id, splitBp: 6_000, effectiveFrom: new Date("2026-01-01T00:00:00Z") } });
      const insurer = await qaInsurer(h.owner(), org.orgId);
      const { lineIds } = await qaImport(h.owner(), org.orgId, org.owner.userId, insurer, "2026-10", [{ number: "HIST-1", amountMinor: 900_00n }]);
      await h.owner().statementLine.updateMany({ where: { id: { in: lineIds } }, data: { advisorId: identity.id } });
      expect(unwrap(await listMembers(h.db(), org.owner.ctx)).unlinkedAdvisors.map((a) => a.id)).toContain(identity.id);
      const created = unwrap(await createInvitation(h.db(), org.owner.ctx, { role: "advisor", advisorId: identity.id }, APP_URL));
      unwrap(await revokeInvitation(h.db(), org.owner.ctx, { invitationId: created.invitationId }));
      // QA-50's fix retires an identity "nothing refers to"; this one has splits and paid lines.
      expect(await h.owner().advisor.findUniqueOrThrow({ where: { id: identity.id }, select: { active: true } })).toEqual({ active: true });
      expect(unwrap(await listMembers(h.db(), org.owner.ctx)).unlinkedAdvisors.map((a) => a.id)).toContain(identity.id);
    } finally {
      await dropOrg(h.owner(), org);
    }
  });

  it("a revoked manager invitation touches no identity; a second revoke is NOT_FOUND", async () => {
    const org = await qaOrg(h.owner());
    try {
      const before = await h.owner().advisor.findMany({ where: { orgId: org.orgId }, select: { id: true, active: true }, orderBy: { id: "asc" } });
      const created = unwrap(await createInvitation(h.db(), org.owner.ctx, { role: "manager", label: `Účetní ${randomUUID().slice(0, 4)}` }, APP_URL));
      unwrap(await revokeInvitation(h.db(), org.owner.ctx, { invitationId: created.invitationId }));
      expect(await revokeInvitation(h.db(), org.owner.ctx, { invitationId: created.invitationId })).toEqual({ ok: false, code: "NOT_FOUND" });
      expect(await h.owner().advisor.findMany({ where: { orgId: org.orgId }, select: { id: true, active: true }, orderBy: { id: "asc" } })).toEqual(before);
    } finally {
      await dropOrg(h.owner(), org);
    }
  });
});
