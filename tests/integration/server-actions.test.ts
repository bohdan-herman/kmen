import { randomUUID } from "node:crypto";

import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { DEFAULT_BOOK_FILTER } from "@/features/book/schemas";

import { allowAll, denyAll, FakeQueue, MemoryBucket } from "../support/bindings";
import { setupIsolationWorld } from "../support/isolation";
import { createInsurer } from "../support/matching-book";

/*
 * The server actions are public HTTP endpoints (architecture §9.2): each one
 * resolves the caller's membership itself. These tests call the real
 * actions with the real `getMembership()` (read through RLS) and only the
 * session lookup, Next's request APIs and the Worker bindings replaced:
 * no session, an outsider and another tenant's org all get NOT_FOUND and
 * change nothing; a member's malformed input is refused by the data layer;
 * a member's valid input succeeds and revalidates the screen.
 */

const session = vi.hoisted(() => ({ userId: null as string | null }));
const holder = vi.hoisted((): { db: unknown; env: Record<string, unknown> } => ({ db: undefined, env: {} }));
const nextCache = vi.hoisted(() => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn(), updateTag: vi.fn(), refresh: vi.fn() }));
const navigation = vi.hoisted(() => ({
  notFound: vi.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
  redirect: vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT ${url}`);
  }),
}));

vi.mock("next/cache", () => nextCache);
vi.mock("next/navigation", () => navigation);
vi.mock("next/headers", () => ({ headers: () => Promise.resolve(new Headers({ "cf-ray": "ray-actions", "cf-connecting-ip": "203.0.113.9" })) }));
vi.mock("@opennextjs/cloudflare", () => ({ getCloudflareContext: () => ({ env: holder.env }) }));
vi.mock("@/server/db/client", () => ({ getDb: () => holder.db }));
vi.mock("@/server/auth/better-auth", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  // The session lookup only: everything after it (membership through RLS, roles) is the real code.
  createAuth: () => ({
    api: { getSession: () => Promise.resolve(session.userId === null ? null : { user: { id: session.userId, email: "actions@example.com" }, session: { id: "session-1", createdAt: new Date() } }) },
  }),
}));

const h = setupIsolationWorld();
const queue = new FakeQueue();

const book = await import("@/features/book/server/actions");
const inbox = await import("@/features/matching/server/inbox-actions");
const rules = await import("@/features/matching/server/actions");
const ledger = await import("@/features/ledger/server/actions");
const clients = await import("@/features/clients/server/actions");
const insurers = await import("@/features/insurers/server/actions");
const statements = await import("@/features/statements/server/actions");
const deadlines = await import("@/features/deadlines/server/actions");
const demo = await import("@/features/demo/server/actions");
const { suggestRouteDeps } = await import("@/features/ai/server/deps");

function signIn(userId: string | null): void {
  session.userId = userId;
}

const NOT_FOUND = { ok: false, code: "NOT_FOUND" };
const COUNTER = { value: 0 };

function uniqueCode(): string {
  COUNTER.value += 1;
  // Three letters, unique per run and per case (short codes are unique per organisation).
  const n = Number.parseInt(randomUUID().slice(0, 6), 16) + COUNTER.value;
  return [0, 1, 2].map((shift) => String.fromCharCode(65 + (Math.floor(n / 26 ** shift) % 26))).join("");
}

function policyInput(overrides: Record<string, unknown> = {}) {
  COUNTER.value += 1;
  return {
    insurerId: h.seed().insurers.x,
    policyNumber: `ACT-${randomUUID().slice(0, 8)}`,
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
    client: { mode: "new", client: { kind: "person", displayName: `Akční Jitka ${COUNTER.value}`, ico: "", email: "", phone: "" } },
    ...overrides,
  };
}

beforeAll(() => {
  holder.db = h.db();
  holder.env = {
    APP_ENV: "local",
    APP_URL: "http://localhost:3000",
    HYPERDRIVE: { connectionString: "postgres://unused@localhost/unused" },
    BETTER_AUTH_SECRET: "actions-test-secret-0123456789abcdef",
    TURNSTILE_SITE_KEY: "1x00000000000000000000BB",
    TURNSTILE_SECRET_KEY: "1x0000000000000000000000000000000AA",
    RL_AUTH: allowAll,
    RL_INGEST: allowAll,
    RL_AI: allowAll,
    STATEMENTS: new MemoryBucket().asBinding(),
    JOBS: queue.asBinding(),
  };
});

beforeEach(() => {
  nextCache.revalidatePath.mockClear();
  signIn(null);
});

describe("every action refuses a caller who is not a member", () => {
  // [name, call with org X in the input]: none may answer anything but NOT_FOUND.
  const calls = (): [string, (orgId: unknown) => Promise<unknown>][] => {
    const id = randomUUID();
    return [
      ["loadBookPage", (orgId) => book.loadBookPageAction(orgId, DEFAULT_BOOK_FILTER, "")],
      ["bookTotals", (orgId) => book.bookTotalsAction(orgId, DEFAULT_BOOK_FILTER)],
      ["policyDetail", (orgId) => book.policyDetailAction(orgId, id)],
      ["createPolicy", (orgId) => book.createPolicyAction(orgId, policyInput())],
      ["updatePolicy", (orgId) => book.updatePolicyAction(orgId, { id, version: 1, policy: policyInput() })],
      ["editPolicyInline", (orgId) => book.editPolicyInlineAction(orgId, { id, version: 1, field: "premium", premiumAnnualMinor: 1 })],
      ["bulkAssignAdvisor", (orgId) => book.bulkAssignAdvisorAction(orgId, { policyIds: [id], advisorId: id })],
      ["saveBookView", (orgId) => book.saveBookViewAction(orgId, { name: "x", isShared: false, state: DEFAULT_BOOK_FILTER })],
      ["deleteBookView", (orgId) => book.deleteBookViewAction(orgId, { viewId: id })],
      ["lookupClients", (orgId) => book.lookupClientsAction(orgId, { q: "Nov" })],
      ["resolveExceptions", (orgId) => inbox.resolveExceptionsAction({ orgId, items: [{ id, version: 1 }], resolution: "written_off" })],
      ["reopenExceptions", (orgId) => inbox.reopenExceptionsAction({ orgId, items: [{ id, version: 1 }] })],
      ["assignExceptions", (orgId) => inbox.assignExceptionsAction({ orgId, ids: [id], assigneeId: null })],
      ["snoozeExceptions", (orgId) => inbox.snoozeExceptionsAction({ orgId, ids: [id], until: "2099-01-01" })],
      ["confirmSuggestedMatches", (orgId) => inbox.confirmSuggestedMatchesAction({ orgId, ids: [id] })],
      ["matchLineManually", (orgId) => inbox.matchLineManuallyAction({ orgId, exceptionId: id, policyId: id })],
      ["createRuleFromGroup", (orgId) => inbox.createRuleFromGroupAction({ orgId, groupKey: "x", expectedCount: 1 })],
      ["exceptionDetail", (orgId) => inbox.exceptionDetailAction({ orgId, id })],
      ["searchPolicies", (orgId) => inbox.searchPoliciesAction({ orgId, insurerId: id, q: "INB" })],
      ["groupPage", (orgId) => inbox.groupPageAction({ orgId, period: "2026-11", groupKey: "missing_payment", after: id })],
      ["moveRule", (orgId) => rules.moveRuleAction({ orgId, ruleId: id, direction: "up" })],
      ["setRuleActive", (orgId) => rules.setRuleActiveAction({ orgId, ruleId: id, active: false })],
      ["closePeriod", (orgId) => ledger.closePeriodAction({ orgId, periodId: id, expectedVersion: 1, writeOffOpen: false })],
      ["createAdjustment", (orgId) => ledger.createAdjustmentAction({ orgId, periodId: id, advisorId: id, amountMinor: 100, reason: "x" })],
      ["addSplit", (orgId) => ledger.addSplitAction({ orgId, advisorId: id, splitBp: 5_000, effectiveFrom: "2030-01" })],
      ["loadClientsPage", (orgId) => clients.loadClientsPageAction(orgId, "", null)],
      ["clientDetail", (orgId) => clients.clientDetailAction(orgId, id)],
      ["createClient", (orgId) => clients.createClientAction(orgId, { advisorId: id, client: { kind: "person", displayName: "X", ico: "", email: "", phone: "" } })],
      ["updateClient", (orgId) => clients.updateClientAction(orgId, { id, version: 1, advisorId: id, client: { kind: "person", displayName: "X", ico: "", email: "", phone: "" } })],
      ["createInsurer", (orgId) => insurers.createInsurerAction(orgId, { name: "Cizí", shortCode: "CIZ", statementDayOfMonth: 5, active: true })],
      ["updateInsurer", (orgId) => insurers.updateInsurerAction(orgId, { id, name: "Cizí", shortCode: "CIZ", statementDayOfMonth: 5, active: true })],
      ["discardStatement", (orgId) => statements.discardStatementAction({ orgId, fileId: id })],
      ["deadline", (orgId) => deadlines.deadlineAction(orgId, { kind: "payout_due", subjectKey: "payout:2026-11", version: null, action: { op: "done" } })],
    ];
  };

  it("answers NOT_FOUND without a session, to an outsider, for another tenant and for a malformed org id", async () => {
    const { orgX, orgY, outsider, ownerY } = h.world();
    for (const [name, call] of calls()) {
      signIn(null);
      expect([name, await call(orgX)]).toEqual([name, NOT_FOUND]);
      signIn(outsider);
      expect([name, await call(orgX)]).toEqual([name, NOT_FOUND]);
      // Org Y's owner naming org X: membership is read through RLS for the org in the input.
      signIn(ownerY);
      expect([name, await call(orgX)]).toEqual([name, NOT_FOUND]);
      expect([name, await call("not-a-uuid")]).toEqual([name, NOT_FOUND]);
      expect([name, await call(42)]).toEqual([name, NOT_FOUND]);
    }
    // Inputs without an org id at all.
    signIn(ownerY);
    expect(await inbox.resolveExceptionsAction(null)).toEqual(NOT_FOUND);
    expect(await inbox.exceptionDetailAction("x")).toEqual(NOT_FOUND);
    expect(await ledger.closePeriodAction(undefined)).toEqual(NOT_FOUND);
    expect(await rules.moveRuleAction({})).toEqual(NOT_FOUND);
    expect(await statements.discardStatementAction(7)).toEqual(NOT_FOUND);
    expect(nextCache.revalidatePath).not.toHaveBeenCalled();
    // Nothing was written into org X by any of them.
    expect(await h.owner().policy.count({ where: { orgId: orgX, policyNumber: { startsWith: "ACT-" } } })).toBe(0);
    expect(await h.owner().insurer.count({ where: { orgId: orgX, name: "Cizí" } })).toBe(0);
    expect(orgY).not.toBe(orgX);
  }, 120_000);
});

describe("book actions", () => {
  it("create, read, edit, assign and list policies for a manager, revalidating the book", async () => {
    const { managerX, orgX, advisorIdB } = h.world();
    signIn(managerX);
    const created = await book.createPolicyAction(orgX, policyInput());
    if (!created.ok) throw new Error(created.code);
    expect(nextCache.revalidatePath).toHaveBeenCalledWith(`/app/${orgX}/book`);

    const detail = await book.policyDetailAction(orgX, created.value.id);
    expect(detail).toMatchObject({ ok: true, value: { id: created.value.id, version: 1 } });

    const edited = await book.editPolicyInlineAction(orgX, { id: created.value.id, version: 1, field: "premium", premiumAnnualMinor: 500_000 });
    expect(edited).toMatchObject({ ok: true, value: { id: created.value.id, premiumAnnualMinor: 500_000 } });

    nextCache.revalidatePath.mockClear();
    const updated = await book.updatePolicyAction(orgX, { id: created.value.id, version: 2, policy: policyInput({ policyNumber: `ACT-U-${randomUUID().slice(0, 6)}` }) });
    expect(updated).toEqual({ ok: true, value: { id: created.value.id } });
    expect(nextCache.revalidatePath).toHaveBeenCalledWith(`/app/${orgX}/book`, "layout");

    expect(await book.bulkAssignAdvisorAction(orgX, { policyIds: [created.value.id], advisorId: advisorIdB })).toEqual({ ok: true, value: { updated: 1 } });

    // Later pages need the cursor the first page signed; a forged one is refused.
    expect(await book.loadBookPageAction(orgX, DEFAULT_BOOK_FILTER, "eyJ.forged")).toMatchObject({ ok: false });
    expect(await book.bookTotalsAction(orgX, DEFAULT_BOOK_FILTER)).toMatchObject({ ok: true });
    expect(await book.lookupClientsAction(orgX, { q: "Akční" })).toMatchObject({ ok: true });
  });

  it("refuses malformed input and stale versions without revalidating", async () => {
    const { managerX, orgX } = h.world();
    signIn(managerX);
    expect(await book.loadBookPageAction(orgX, DEFAULT_BOOK_FILTER, 5)).toEqual({ ok: false, code: "VALIDATION" });
    expect(await book.createPolicyAction(orgX, { ...policyInput(), premiumAnnualMinor: -1 })).toMatchObject({ ok: false, code: "VALIDATION" });
    expect(await book.updatePolicyAction(orgX, { id: "x" })).toMatchObject({ ok: false, code: "VALIDATION" });
    expect(await book.saveBookViewAction(orgX, { name: "" })).toMatchObject({ ok: false, code: "VALIDATION" });
    expect(await book.deleteBookViewAction(orgX, { viewId: randomUUID() })).toEqual(NOT_FOUND);
    expect(nextCache.revalidatePath).not.toHaveBeenCalled();
  });

  it("saves and deletes a view, and keeps advisors to their own book", async () => {
    const { managerX, advisorX, orgX, advisorIdB } = h.world();
    signIn(managerX);
    const saved = await book.saveBookViewAction(orgX, { name: `Akce ${randomUUID().slice(0, 6)}`, isShared: false, state: { ...DEFAULT_BOOK_FILTER, window: 30, columns: ["client", "notice"], density: "compact" } });
    if (!saved.ok) throw new Error(saved.code);
    expect(await book.deleteBookViewAction(orgX, { viewId: saved.value.id })).toEqual({ ok: true, value: null });
    expect(nextCache.revalidatePath).toHaveBeenCalledTimes(2);

    signIn(advisorX);
    expect(await book.createPolicyAction(orgX, policyInput({ advisorId: advisorIdB }))).toMatchObject({ ok: false });
    expect(await book.policyDetailAction(orgX, h.seed().policies.xB)).toEqual(NOT_FOUND);
    expect(await book.bulkAssignAdvisorAction(orgX, { policyIds: [h.seed().policies.xA], advisorId: advisorIdB })).toEqual({ ok: false, code: "FORBIDDEN" });
  });
});

describe("inbox actions", () => {
  it("resolve and reopen an exception for a manager, revalidating the inbox", async () => {
    const { managerX, orgX } = h.world();
    signIn(managerX);
    const id = h.seed().exceptions.xB;
    const before = await h.owner().exception.findUniqueOrThrow({ where: { id }, select: { version: true } });
    const resolved = await inbox.resolveExceptionsAction({ orgId: orgX, items: [{ id, version: before.version }], resolution: "written_off" });
    expect(resolved).toMatchObject({ ok: true, value: { updated: [{ id, version: before.version + 1 }] } });
    expect(nextCache.revalidatePath).toHaveBeenCalledWith(`/app/${orgX}/exceptions`);
    const reopened = await inbox.reopenExceptionsAction({ orgId: orgX, items: [{ id, version: before.version + 1 }] });
    expect(reopened).toMatchObject({ ok: true, value: { updated: [{ id, version: before.version + 2 }] } });

    expect(await inbox.exceptionDetailAction({ orgId: orgX, id })).toMatchObject({ ok: true, value: { id } });
    expect(await inbox.searchPoliciesAction({ orgId: orgX, insurerId: h.seed().insurers.x, q: "zz-nothing-like-this" })).toEqual({ ok: true, value: [] });
    expect(await inbox.groupPageAction({ orgId: orgX, period: "2026-11", groupKey: "no-such-group", after: randomUUID() })).toMatchObject({ ok: true, value: { rows: [], nextAfter: null } });
  });

  it("refuses malformed decisions without revalidating", async () => {
    const { managerX, orgX } = h.world();
    signIn(managerX);
    const id = randomUUID();
    for (const result of [
      await inbox.resolveExceptionsAction({ orgId: orgX, items: [], resolution: "written_off" }),
      await inbox.reopenExceptionsAction({ orgId: orgX, items: "x" }),
      await inbox.assignExceptionsAction({ orgId: orgX, ids: "x" }),
      await inbox.snoozeExceptionsAction({ orgId: orgX, ids: [id], until: "yesterday" }),
      await inbox.confirmSuggestedMatchesAction({ orgId: orgX, ids: [] }),
      await inbox.matchLineManuallyAction({ orgId: orgX, id: "x" }),
      await inbox.createRuleFromGroupAction({ orgId: orgX, groupKey: 5 }),
    ]) {
      expect(result).toMatchObject({ ok: false, code: "VALIDATION" });
    }
    expect(nextCache.revalidatePath).not.toHaveBeenCalled();
  });

  it("assign and snooze an exception within the next 90 days", async () => {
    const { managerX, advisorX, orgX } = h.world();
    signIn(managerX);
    const id = h.seed().exceptions.xA;
    const assigned = await inbox.assignExceptionsAction({ orgId: orgX, ids: [id], assigneeId: advisorX });
    expect(assigned).toMatchObject({ ok: true, value: [{ id }] });
    const inAWeek = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
    expect(await inbox.snoozeExceptionsAction({ orgId: orgX, ids: [id], until: "2099-01-01" })).toEqual({ ok: false, code: "VALIDATION", fieldErrors: { until: ["out_of_range"] } });
    expect(await inbox.snoozeExceptionsAction({ orgId: orgX, ids: [id], until: inAWeek })).toMatchObject({ ok: true, value: [{ id }] });
    expect(await inbox.snoozeExceptionsAction({ orgId: orgX, ids: [id], until: null })).toMatchObject({ ok: true, value: [{ id }] });
    expect(nextCache.revalidatePath).toHaveBeenCalledTimes(3);
    expect(await h.owner().exception.findUniqueOrThrow({ where: { id }, select: { assigneeId: true, snoozedUntil: true } })).toEqual({ assigneeId: advisorX, snoozedUntil: null });
  });
});

describe("rule actions", () => {
  it("switch a rule off and move it, sending the re-match after the commit", async () => {
    const { managerX, orgX } = h.world();
    const insurer = await createInsurer(h.owner(), orgX, uniqueCode(), [
      { op: "strip_prefix", arg: "A-" },
      { op: "strip_prefix", arg: "B-" },
    ]);
    const ruleIds = (await h.owner().normalizationRule.findMany({ where: { insurerId: insurer.insurerId }, orderBy: { position: "asc" }, select: { id: true } })).map((rule) => rule.id);
    signIn(managerX);
    const sentBefore = queue.sent.length;
    expect(await rules.setRuleActiveAction({ orgId: orgX, ruleId: ruleIds[0], active: false })).toEqual({ ok: true, value: { rulesVersion: 2 } });
    expect(queue.sent.length).toBe(sentBefore + 1);
    expect(nextCache.revalidatePath).toHaveBeenCalledWith(`/app/${orgX}/settings/rules`);

    // The queue refusing does not undo the committed change: the stale-job sweep sends it later.
    queue.failNext = true;
    expect(await rules.moveRuleAction({ orgId: orgX, ruleId: ruleIds[1], direction: "up" })).toEqual({ ok: true, value: { rulesVersion: 3 } });
    expect(queue.sent.length).toBe(sentBefore + 1);
    expect(await h.owner().jobRun.count({ where: { subjectId: insurer.insurerId, type: "rematch_insurer" } })).toBe(2);

    expect(await rules.moveRuleAction({ orgId: orgX, ruleId: ruleIds[1], direction: "up" })).toEqual({ ok: false, code: "CONFLICT" });
    expect(await rules.setRuleActiveAction({ orgId: orgX, ruleId: "x", active: true })).toMatchObject({ ok: false, code: "VALIDATION" });
  });
});

describe("ledger actions", () => {
  it("adds an adjustment and a split, revalidating; a malformed close changes nothing", async () => {
    const { managerX, orgX, periodX, advisorIdA } = h.world();
    signIn(managerX);
    const adjusted = await ledger.createAdjustmentAction({ orgId: orgX, periodId: periodX, advisorId: advisorIdA, amountMinor: 12_00, reason: "Oprava z akce" });
    expect(adjusted).toMatchObject({ ok: true });
    expect(nextCache.revalidatePath).toHaveBeenCalledWith(`/app/${orgX}/periods`, "layout");

    const split = await ledger.addSplitAction({ orgId: orgX, advisorId: advisorIdA, splitBp: 6_000, effectiveFrom: "2031-04" });
    expect(split).toEqual({ ok: true, value: { splitBp: 6_000, effectiveFrom: "2031-04" } });
    expect(nextCache.revalidatePath).toHaveBeenCalledWith(`/app/${orgX}/settings/splits`);

    nextCache.revalidatePath.mockClear();
    expect(await ledger.createAdjustmentAction({ orgId: orgX, periodId: periodX, advisorId: advisorIdA, amountMinor: 0, reason: "" })).toMatchObject({ ok: false, code: "VALIDATION" });
    expect(await ledger.addSplitAction({ orgId: orgX, advisorId: advisorIdA, splitBp: 10_001, effectiveFrom: "2031-05" })).toMatchObject({ ok: false, code: "VALIDATION" });
    expect(nextCache.revalidatePath).not.toHaveBeenCalled();

    expect(await ledger.closePeriodAction({ orgId: orgX, periodId: periodX, expectedVersion: "1", writeOffOpen: false })).toEqual({ ok: false, code: "VALIDATION" });
    expect(await h.owner().period.findUniqueOrThrow({ where: { id: periodX }, select: { status: true } })).toEqual({ status: "open" });
  });

  it("keeps advisors away from closing and adjusting", async () => {
    const { advisorX, orgX, periodX, advisorIdA } = h.world();
    signIn(advisorX);
    expect(await ledger.closePeriodAction({ orgId: orgX, periodId: periodX, expectedVersion: 1, writeOffOpen: false })).toEqual({ ok: false, code: "FORBIDDEN" });
    expect(await ledger.createAdjustmentAction({ orgId: orgX, periodId: periodX, advisorId: advisorIdA, amountMinor: 100, reason: "Sobě" })).toMatchObject({ ok: false });
  });
});

describe("client actions", () => {
  it("create, update, read and list a client for a manager", async () => {
    const { managerX, orgX, advisorIdA, advisorIdB } = h.world();
    signIn(managerX);
    // The list search is fuzzy (trigram similarity >= 0.3): the name shares no word with the
    // file's other clients ("Akční Jitka n" from the policy tests), so only this client matches.
    // A random suffix made it match them in about 1 run of 4.
    const name = "Ovocná Zdeňka";
    const created = await clients.createClientAction(orgX, { advisorId: advisorIdA, client: { kind: "person", displayName: name, ico: "", email: "", phone: "" } });
    if (!created.ok) throw new Error(created.code);
    expect(nextCache.revalidatePath).toHaveBeenCalledWith(`/app/${orgX}/clients`);
    const updated = await clients.updateClientAction(orgX, { id: created.value.id, version: 1, advisorId: advisorIdB, client: { kind: "person", displayName: `${name} B`, ico: "", email: "", phone: "" } });
    expect(updated).toEqual({ ok: true, value: { id: created.value.id } });
    expect(await clients.clientDetailAction(orgX, created.value.id)).toMatchObject({ ok: true, value: { id: created.value.id } });
    const page = await clients.loadClientsPageAction(orgX, name, null);
    expect(page.ok && page.value.rows.map((row) => row.id)).toEqual([created.value.id]);
    expect(await clients.loadClientsPageAction(orgX, "", "forged-cursor")).toMatchObject({ ok: false });

    nextCache.revalidatePath.mockClear();
    expect(await clients.createClientAction(orgX, { advisorId: advisorIdA, client: { kind: "company", displayName: "Firma", ico: "12345678", email: "", phone: "" } })).toMatchObject({ ok: false, code: "VALIDATION" });
    expect(await clients.updateClientAction(orgX, { id: created.value.id, version: 1, advisorId: advisorIdB, client: { kind: "person", displayName: "Stará", ico: "", email: "", phone: "" } })).toMatchObject({ ok: false, code: "VERSION_CONFLICT" });
    expect(nextCache.revalidatePath).not.toHaveBeenCalled();
  });
});

describe("insurer actions", () => {
  it("lets a manager add and rename an insurer and refuses advisors and duplicates", async () => {
    const { managerX, advisorX, orgX } = h.world();
    const code = uniqueCode();
    signIn(managerX);
    const created = await insurers.createInsurerAction(orgX, { name: "Akční pojišťovna", shortCode: code, statementDayOfMonth: 12, active: true });
    if (!created.ok) throw new Error(created.code);
    expect(nextCache.revalidatePath).toHaveBeenCalledWith(`/app/${orgX}`, "layout");
    expect(await insurers.updateInsurerAction(orgX, { id: created.value.id, name: "Akční pojišťovna a.s.", shortCode: code, statementDayOfMonth: 15, active: true })).toEqual({ ok: true, value: null });

    nextCache.revalidatePath.mockClear();
    expect(await insurers.createInsurerAction(orgX, { name: "Dvojník", shortCode: code, statementDayOfMonth: 1, active: true })).toMatchObject({ ok: false, code: "CONFLICT" });
    expect(await insurers.updateInsurerAction(orgX, { id: created.value.id, name: "", shortCode: code, statementDayOfMonth: 40, active: true })).toMatchObject({ ok: false, code: "VALIDATION" });
    signIn(advisorX);
    expect(await insurers.createInsurerAction(orgX, { name: "Poradcova", shortCode: uniqueCode(), statementDayOfMonth: 1, active: true })).toEqual({ ok: false, code: "FORBIDDEN" });
    expect(nextCache.revalidatePath).not.toHaveBeenCalled();
  });
});

describe("statement and deadline actions", () => {
  it("discards a statement file for a manager only", async () => {
    const { managerX, advisorX, orgX } = h.world();
    const fileId = h.seed().statementFiles.x;
    signIn(advisorX);
    expect(await statements.discardStatementAction({ orgId: orgX, fileId })).toEqual(NOT_FOUND);
    signIn(managerX);
    expect(await statements.discardStatementAction({ orgId: orgX, fileId: "x" })).toEqual({ ok: false, code: "VALIDATION" });
    expect(nextCache.revalidatePath).not.toHaveBeenCalled();
    const discarded = await statements.discardStatementAction({ orgId: orgX, fileId });
    if (discarded.ok) {
      expect(nextCache.revalidatePath).toHaveBeenCalledWith(`/app/${orgX}/statements`);
      expect(await h.owner().statementFile.findUniqueOrThrow({ where: { id: fileId }, select: { status: true } })).toEqual({ status: "discarded" });
      // The original left R2 at once (SEC-26).
      expect((await h.owner().statementFile.findUniqueOrThrow({ where: { id: fileId }, select: { purgedAt: true } })).purgedAt).not.toBeNull();
    } else {
      // A file with an import that is still being worked on is not discarded; it stays as it was.
      expect(discarded.code).not.toBe("NOT_FOUND");
      expect(await h.owner().statementFile.findUniqueOrThrow({ where: { id: fileId }, select: { status: true } })).not.toEqual({ status: "discarded" });
    }
  });

  it("acts on the payout deadline for a manager and refuses the advisor and bad input", async () => {
    const { managerX, advisorX, orgX } = h.world();
    signIn(advisorX);
    expect(await deadlines.deadlineAction(orgX, { kind: "payout_due", subjectKey: "payout:2026-11", version: null, action: { op: "done" } })).toEqual({ ok: false, code: "FORBIDDEN" });
    signIn(managerX);
    expect(await deadlines.deadlineAction(orgX, { kind: "payout_due", subjectKey: "payout:2026-11", version: null, action: { op: "explode" } })).toMatchObject({ ok: false, code: "VALIDATION" });
    expect(nextCache.revalidatePath).not.toHaveBeenCalled();
    const done = await deadlines.deadlineAction(orgX, { kind: "payout_due", subjectKey: "payout:2026-11", version: null, action: { op: "done" } });
    expect(done).toEqual({ ok: true, value: { version: 1 } });
    expect(nextCache.revalidatePath).toHaveBeenCalledWith(`/app/${orgX}/deadlines`);
  });
});

describe("sandbox action", () => {
  it("sends a visitor without a session to sign-in and refuses a caller over the rate limit", async () => {
    await expect(demo.createSandboxAction()).rejects.toThrow("NEXT_REDIRECT /sign-in?next=/app");
    signIn(h.world().outsider);
    holder.env = { ...holder.env, RL_AUTH: denyAll };
    try {
      expect(await demo.createSandboxAction()).toEqual({ error: "RATE_LIMITED" });
    } finally {
      holder.env = { ...holder.env, RL_AUTH: allowAll };
    }
  });

  it("creates a sandbox and opens it, or names the cap when 25 are live", async () => {
    const { outsider } = h.world();
    signIn(outsider);
    const outcome = await demo.createSandboxAction().then(
      (state) => ({ state, redirect: null as string | null }),
      (error: unknown) => ({ state: null, redirect: error instanceof Error ? error.message : String(error) }),
    );
    try {
      if (outcome.redirect === null) {
        // Another file filled the global cap at the same moment (tests/integration/sandbox.test.ts).
        expect(outcome.state).toEqual({ error: "SANDBOX_CAP" });
        expect(await h.owner().organization.count({ where: { kind: "sandbox", expiresAt: { gt: new Date() } } })).toBeGreaterThanOrEqual(25);
      } else {
        const orgId = /^NEXT_REDIRECT \/app\/([0-9a-f-]{36})$/.exec(outcome.redirect)?.[1];
        expect(orgId).toBeDefined();
        expect(await h.owner().organization.findUniqueOrThrow({ where: { id: orgId ?? "" }, select: { kind: true, createdById: true } })).toEqual({ kind: "sandbox", createdById: outsider });
        expect(queue.sent).toContainEqual(expect.objectContaining({ type: "seed_sandbox", orgId }));
      }
    } finally {
      await h.owner().organization.deleteMany({ where: { createdById: outsider, kind: "sandbox" } });
    }
  });
});

describe("AI suggestion wiring", () => {
  it("is off unless enabled with a priced model, and reads the caller from the session", async () => {
    const { managerX, orgX } = h.world();
    holder.env = { ...holder.env, AI_MAPPING_ENABLED: "false", AI_PROVIDER: "fake" };
    expect(suggestRouteDeps().enabled).toBe(false);

    holder.env = { ...holder.env, AI_MAPPING_ENABLED: "true", AI_PROVIDER: "fake", AI_MODEL: "not-a-priced-model" };
    expect(suggestRouteDeps().enabled).toBe(false);

    holder.env = { ...holder.env, AI_MAPPING_ENABLED: "true", AI_PROVIDER: "fake", AI_MODEL: "claude-haiku-5-5" };
    const deps = suggestRouteDeps();
    expect(deps.enabled).toBe(true);
    expect(deps.appUrl).toBe("http://localhost:3000");
    expect(deps.monthlyBudgetUsd).toBe(10);
    expect(deps.model()).toMatchObject({ name: "claude-haiku-5-5", complete: expect.any(Function) });

    expect(await deps.userId()).toBeNull();
    signIn(managerX);
    expect(await deps.userId()).toBe(managerX);
    expect(await deps.member(orgX)).toMatchObject({ orgId: orgX, role: "manager" });

    holder.env = { ...holder.env, AI_MAPPING_ENABLED: "false", AI_PROVIDER: "anthropic", AI_MODEL: "claude-haiku-5-5" };
    expect(suggestRouteDeps().enabled).toBe(false);
  });
});
