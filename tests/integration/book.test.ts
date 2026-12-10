import { describe, expect, it } from "vitest";

import { getBookOptions, getPolicyDetail } from "@/features/book/server/detail";
import { bulkAssignAdvisor, createPolicy, editPolicyInline, updatePolicy } from "@/features/book/server/policies";
import { bookTotals, listPolicies } from "@/features/book/server/query";
import { deleteBookView, listBookViews, saveBookView } from "@/features/book/server/views";
import { createClient, getClientDetail, listClients, updateClient } from "@/features/clients/server/clients";
import { createInsurer, listInsurers, updateInsurer } from "@/features/insurers/server/insurers";
import { DEFAULT_BOOK_FILTER } from "@/features/book/schemas";
import { lookupClients } from "@/server/search/clients";

import { memberCtx } from "../support/contexts";
import { setupIsolationWorld } from "../support/isolation";

/**
 * The book, clients and insurers data layer (M5) against Postgres with RLS:
 * what the server actions call. Advisors see and change only their own
 * book; forged contexts (another org, a role the user lacks) change nothing.
 */

const h = setupIsolationWorld();
const db = () => h.db();
const SECRET = "integration-cursor-secret-0123456789abcdef";
const TODAY = "2026-12-09";

function ctx() {
  const w = h.world();
  return {
    owner: memberCtx(w.ownerX, w.orgX, "owner", { membershipId: w.membershipOwnerX }),
    manager: memberCtx(w.managerX, w.orgX, "manager", { membershipId: w.membershipManagerX }),
    advisorA: memberCtx(w.advisorX, w.orgX, "advisor", { advisorId: w.advisorIdA, membershipId: w.membershipAdvisorX }),
    advisorB: memberCtx(w.advisorBX, w.orgX, "advisor", { advisorId: w.advisorIdB, membershipId: w.membershipAdvisorBX }),
    forged: memberCtx(w.advisorX, w.orgY, "owner"),
  };
}

let counter = 0;
function policyInput(overrides: Record<string, unknown> = {}) {
  counter += 1;
  return {
    insurerId: h.seed().insurers.x,
    policyNumber: `BK-${String(counter).padStart(7, "0")}`,
    productLine: "motor_liability",
    termKind: "indefinite",
    paymentFrequency: "annual",
    startDate: "2024-01-15",
    currentPeriodStart: "2026-01-15",
    currentPeriodEnd: "2027-01-14",
    endDate: null,
    status: "active",
    endReason: null,
    premiumAnnualMinor: 481_200,
    vehicleCount: 1,
    advisorId: h.world().advisorIdA,
    note: "",
    client: { mode: "new", client: { kind: "person", displayName: `Dvořáková Jitka ${counter}`, ico: "", email: "", phone: "" } },
    ...overrides,
  };
}

async function created(input = policyInput(), as = ctx().manager): Promise<string> {
  const result = await createPolicy(db(), as, input);
  if (!result.ok) {
    throw new Error(`createPolicy failed: ${result.code} ${JSON.stringify(result.fieldErrors)}`);
  }
  return result.value.id;
}

describe("book: create, notice dates and detail", () => {
  it("stores the policy with notice deadline and send-by from the legal rules", async () => {
    const id = await created();
    const detail = await getPolicyDetail(db(), ctx().manager, id, TODAY);
    expect(detail.ok).toBe(true);
    if (detail.ok) {
      expect(detail.value).toMatchObject({ noticeDeadline: "2026-12-03", status: "active", client: { kind: "person" } });
      expect(detail.value.citation?.rule.code).toBe("CZ-OZ-2807");
      expect(detail.value.sendByDate).toBe(detail.value.citation?.sendByDate);
      expect(detail.value.changes[0]?.action).toBe("policy.create");
    }
  });

  it("refuses a duplicate number at the same insurer and points to the existing policy", async () => {
    const input = policyInput();
    const id = await created(input);
    const again = await createPolicy(db(), ctx().manager, { ...input, policyNumber: ` ${input.policyNumber.toLowerCase()} ` });
    expect(again).toEqual({ ok: false, code: "CONFLICT", fieldErrors: { policyNumber: ["duplicate"], duplicateOf: [id] } });
  });

  it("lets an advisor create only in their own book", async () => {
    const own = await createPolicy(db(), ctx().advisorA, policyInput());
    expect(own.ok).toBe(true);
    const other = await createPolicy(db(), ctx().advisorA, policyInput({ advisorId: h.world().advisorIdB }));
    expect(other).toMatchObject({ ok: false, code: "VALIDATION", fieldErrors: { advisorId: ["advisor_own"] } });
  });

  it("answers NOT_FOUND for a colleague's policy, another org's id and a malformed id", async () => {
    const id = await created(policyInput({ advisorId: h.world().advisorIdB }));
    expect(await getPolicyDetail(db(), ctx().advisorA, id, TODAY)).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await getPolicyDetail(db(), ctx().forged, id, TODAY)).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await getPolicyDetail(db(), ctx().manager, h.seed().policies.y, TODAY)).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await getPolicyDetail(db(), ctx().manager, "1; drop table policies", TODAY)).toEqual({ ok: false, code: "NOT_FOUND" });
  });

  it("offers an advisor only themselves in the form, and the insurers' usual number shape", async () => {
    await created(policyInput({ policyNumber: "LP-7654321" }));
    const options = await getBookOptions(db(), ctx().advisorA);
    expect(options.advisors.map((advisor) => advisor.id)).toEqual([h.world().advisorIdA]);
    expect(options.noticeRules.map((rule) => rule.code)).toEqual(expect.arrayContaining(["CZ-OZ-2807", "CZ-OZ-2803-2"]));
    const managerOptions = await getBookOptions(db(), ctx().manager);
    expect(managerOptions.advisors.length).toBeGreaterThan(1);
  });
});

describe("book: list, filters and keyset pages", () => {
  it("shows an advisor only their own book; the manager sees both", async () => {
    const mine = await created(policyInput({ advisorId: h.world().advisorIdA }));
    const theirs = await created(policyInput({ advisorId: h.world().advisorIdB }));
    const asA = await listPolicies(db(), ctx().advisorA, { ...DEFAULT_BOOK_FILTER }, null, { cursorSecret: SECRET, today: TODAY });
    const ids = asA.ok ? asA.value.rows.map((row) => row.id) : [];
    expect(ids).toContain(mine);
    expect(ids).not.toContain(theirs);
    const asManager = await listPolicies(db(), ctx().manager, { ...DEFAULT_BOOK_FILTER, sort: "number", dir: "asc" }, null, { cursorSecret: SECRET, today: TODAY });
    expect(asManager.ok && asManager.value.rows.map((row) => row.id)).toEqual(expect.arrayContaining([mine, theirs]));
    const forged = await listPolicies(db(), ctx().forged, { ...DEFAULT_BOOK_FILTER }, null, { cursorSecret: SECRET, today: TODAY });
    expect(forged.ok && forged.value.rows.map((row) => row.id)).not.toContain(mine);
  });

  it("finds clients with typos and without diacritics", async () => {
    const id = await created(policyInput({ client: { mode: "new", client: { kind: "person", displayName: "Ořechová-Šťastná Žaneta", ico: "", email: "", phone: "" } } }));
    for (const q of ["Orechova", "Ořechová-Šťastná", "Stastna Zaneta"]) {
      const result = await listPolicies(db(), ctx().manager, { ...DEFAULT_BOOK_FILTER, q }, null, { cursorSecret: SECRET, today: TODAY });
      expect(result.ok && result.value.rows.map((row) => row.id)).toContain(id);
    }
  });

  it("filters the renewal window by notice deadline and counts the totals", async () => {
    const soon = await created(policyInput({ currentPeriodStart: "2026-02-20", currentPeriodEnd: "2027-02-19" }));
    const later = await created(policyInput({ currentPeriodStart: "2026-09-01", currentPeriodEnd: "2027-08-31" }));
    const filter = { ...DEFAULT_BOOK_FILTER, window: 60 as const, sort: "notice" as const, dir: "asc" as const };
    const page = await listPolicies(db(), ctx().manager, filter, null, { cursorSecret: SECRET, today: TODAY });
    const ids = page.ok ? page.value.rows.map((row) => row.id) : [];
    expect(ids).toContain(soon);
    expect(ids).not.toContain(later);
    const totals = await bookTotals(db(), ctx().manager, filter, TODAY);
    expect(totals.ok && totals.value.count).toBe(ids.length);
  });

  it("pages with signed cursors and refuses a cursor of another filter or a forged one", async () => {
    for (let index = 0; index < 3; index += 1) {
      await created();
    }
    const filter = { ...DEFAULT_BOOK_FILTER, sort: "number" as const, dir: "asc" as const };
    const first = await listPolicies(db(), ctx().manager, filter, null, { cursorSecret: SECRET, today: TODAY });
    expect(first.ok).toBe(true);
    const cursor = first.ok ? first.value.nextCursor : null;
    if (cursor !== null) {
      expect((await listPolicies(db(), ctx().manager, filter, cursor, { cursorSecret: SECRET, today: TODAY })).ok).toBe(true);
      expect(await listPolicies(db(), ctx().manager, { ...filter, dir: "desc" }, cursor, { cursorSecret: SECRET, today: TODAY })).toMatchObject({ ok: false });
    }
    expect(await listPolicies(db(), ctx().manager, filter, "eyJ.forged", { cursorSecret: SECRET, today: TODAY })).toMatchObject({ ok: false });
  });
});

describe("book: edits, version conflicts and bulk assign", () => {
  it("edits the premium inline and reports a version conflict with the current row", async () => {
    const id = await created();
    const first = await editPolicyInline(db(), ctx().manager, { id, version: 1, field: "premium", premiumAnnualMinor: 500_000 });
    expect(first).toMatchObject({ ok: true, value: { premiumAnnualMinor: 500_000, version: 2 } });
    const stale = await editPolicyInline(db(), ctx().owner, { id, version: 1, field: "premium", premiumAnnualMinor: 600_000 });
    expect(stale).toMatchObject({ ok: false, code: "VERSION_CONFLICT", current: { premiumAnnualMinor: 500_000, version: 2 } });
  });

  it("forbids advisors to move a policy to another advisor", async () => {
    const id = await created(policyInput({ advisorId: h.world().advisorIdA }));
    expect(await editPolicyInline(db(), ctx().advisorA, { id, version: 1, field: "advisor", advisorId: h.world().advisorIdB })).toEqual({ ok: false, code: "FORBIDDEN" });
  });

  it("rolls back a new client when the form's version is stale", async () => {
    const id = await created();
    await editPolicyInline(db(), ctx().manager, { id, version: 1, field: "premium", premiumAnnualMinor: 700_000 });
    const name = `Nový klient ${Date.now()}`;
    const stale = await updatePolicy(db(), ctx().manager, {
      id,
      version: 1,
      policy: { ...policyInput(), client: { mode: "new", client: { kind: "person", displayName: name, ico: "", email: "", phone: "" } } },
    });
    expect(stale).toMatchObject({ ok: false, code: "VERSION_CONFLICT" });
    expect(await h.owner().client.count({ where: { displayName: name } })).toBe(0);
  });

  it("assigns in bulk for managers only, within the organisation", async () => {
    const ids = [await created(), await created()];
    expect(await bulkAssignAdvisor(db(), ctx().advisorA, { policyIds: ids, advisorId: h.world().advisorIdA })).toEqual({ ok: false, code: "FORBIDDEN" });
    expect(await bulkAssignAdvisor(db(), ctx().manager, { policyIds: ids, advisorId: h.world().houseY })).toMatchObject({ ok: false, code: "VALIDATION" });
    expect(await bulkAssignAdvisor(db(), ctx().manager, { policyIds: [...ids, h.seed().policies.y], advisorId: h.world().advisorIdB })).toEqual({ ok: true, value: { updated: 2 } });
    expect(await h.owner().policy.findUnique({ where: { id: h.seed().policies.y }, select: { advisorId: true } })).toEqual({ advisorId: h.world().houseY });
  });
});

describe("saved views", () => {
  it("saves, overwrites by name, shares and deletes only one's own", async () => {
    const state = { ...DEFAULT_BOOK_FILTER, window: 30, columns: ["client", "notice"], density: "compact" };
    const saved = await saveBookView(db(), ctx().manager, { name: "Výpovědi ≤ 30 dní", isShared: true, state });
    expect(saved.ok).toBe(true);
    const again = await saveBookView(db(), ctx().manager, { name: "Výpovědi ≤ 30 dní", isShared: true, state: { ...state, window: 60 } });
    expect(again.ok && saved.ok && again.value.id === saved.value.id).toBe(true);
    const seenByAdvisor = await listBookViews(db(), ctx().advisorA);
    expect(seenByAdvisor.find((view) => view.name === "Výpovědi ≤ 30 dní")).toMatchObject({ isShared: true, isMine: false, state: { window: 60 } });
    const viewId = saved.ok ? saved.value.id : "";
    expect(await deleteBookView(db(), ctx().advisorA, { viewId })).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await deleteBookView(db(), ctx().manager, { viewId })).toEqual({ ok: true, value: null });
  });
});

describe("clients", () => {
  it("lists, searches with typos and suggests the closest names", async () => {
    const made = await createClient(db(), ctx().manager, { advisorId: h.world().advisorIdA, client: { kind: "person", displayName: "Dvořáková Jitka Zkušební", ico: "", email: "", phone: "" } });
    expect(made.ok).toBe(true);
    const found = await listClients(db(), ctx().manager, "Dvorakova Jitka", null, SECRET);
    expect(found.ok && found.value.rows.map((row) => row.name)).toContain("Dvořáková Jitka Zkušební");
    const none = await listClients(db(), ctx().manager, "Dvořáček Xaver", null, SECRET);
    expect(none.ok && none.value.rows).toEqual([]);
    const lookup = await lookupClients(db(), ctx().manager, { q: "Dvorakova" });
    expect(lookup.ok && lookup.value.length).toBeGreaterThan(0);
  });

  it("folds names and queries with the same SQL function, LIKE metacharacters literal", async () => {
    await createClient(db(), ctx().manager, { advisorId: h.world().advisorIdA, client: { kind: "person", displayName: "Ořechová-Šťastná Žaneta", ico: "", email: "", phone: "" } });
    const folded = await listClients(db(), ctx().manager, "orechova-stastna", null, SECRET);
    expect(folded.ok && folded.value.rows.map((row) => row.name)).toContain("Ořechová-Šťastná Žaneta");
    const accented = await lookupClients(db(), ctx().manager, { q: "ŠŤASTNÁ" });
    expect(accented.ok && accented.value.map((row) => row.name)).toContain("Ořechová-Šťastná Žaneta");
    const wildcard = await listClients(db(), ctx().manager, "%_%", null, SECRET);
    expect(wildcard.ok && wildcard.value.rows).toEqual([]);
  });

  it("keeps advisors to their own clients and refuses a bad IČO", async () => {
    const theirs = await createClient(db(), ctx().manager, { advisorId: h.world().advisorIdB, client: { kind: "company", displayName: "Autodoprava Valenta s.r.o.", ico: "25596641", email: "", phone: "" } });
    const id = theirs.ok ? theirs.value.id : "";
    expect(await getClientDetail(db(), ctx().advisorA, id)).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await getClientDetail(db(), ctx().forged, id)).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await createClient(db(), ctx().advisorA, { advisorId: h.world().advisorIdB, client: { kind: "person", displayName: "X", ico: "", email: "", phone: "" } })).toMatchObject({
      ok: false,
      fieldErrors: { advisorId: ["advisor_own"] },
    });
    expect(await createClient(db(), ctx().manager, { advisorId: h.world().advisorIdA, client: { kind: "company", displayName: "Firma", ico: "12345678", email: "", phone: "" } })).toMatchObject({
      ok: false,
      fieldErrors: { "client.ico": ["ico_checksum"] },
    });
    const update = await updateClient(db(), ctx().manager, { id, version: 99, advisorId: h.world().advisorIdB, client: { kind: "company", displayName: "Valenta", ico: "25596641", email: "", phone: "" } });
    expect(update).toEqual({ ok: false, code: "VERSION_CONFLICT" });
  });
});

describe("insurers", () => {
  it("lets managers create and edit, refuses a duplicate code, and hides the list from advisors", async () => {
    const made = await createInsurer(db(), ctx().manager, { name: "Javorová pojišťovna", shortCode: "jav", statementDayOfMonth: 12, active: true });
    expect(made.ok).toBe(true);
    expect(await createInsurer(db(), ctx().manager, { name: "Jiná", shortCode: "JAV", statementDayOfMonth: 5, active: true })).toEqual({
      ok: false,
      code: "CONFLICT",
      fieldErrors: { shortCode: ["code_taken"] },
    });
    expect(await createInsurer(db(), ctx().advisorA, { name: "Advisorova", shortCode: "ADV", statementDayOfMonth: 5, active: true })).toEqual({ ok: false, code: "FORBIDDEN" });
    expect(await listInsurers(db(), ctx().advisorA)).toEqual({ ok: false, code: "FORBIDDEN" });
    const id = made.ok ? made.value.id : "";
    expect(await updateInsurer(db(), ctx().forged, { id, name: "Ukradená", shortCode: "UKR", statementDayOfMonth: 1, active: false })).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await updateInsurer(db(), ctx().manager, { id, name: "Javorová pojišťovna a.s.", shortCode: "JAV", statementDayOfMonth: 15, active: true })).toEqual({ ok: true, value: null });
  });
});
