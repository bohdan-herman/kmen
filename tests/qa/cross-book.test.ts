import { randomUUID } from "node:crypto";

import { describe, expect, it } from "vitest";

import { DEFAULT_BOOK_FILTER } from "@/features/book/schemas";
import { getPolicyDetail } from "@/features/book/server/detail";
import { createPolicy, editPolicyInline, updatePolicy } from "@/features/book/server/policies";
import { listPolicies } from "@/features/book/server/query";
import { type ClientListDto, getClientDetail, listClients, updateClient } from "@/features/clients/server/clients";
import { actOnDeadline, listDeadlines } from "@/features/deadlines/server/deadlines";
import { addDays } from "@/features/legal/dates";
import type { MemberContext } from "@/server/auth/context";
import type { Result } from "@/server/errors";
import { lookupClients } from "@/server/search/clients";
import { canonicalKey } from "@/shared/policy-key";

import { CURSOR_SECRET, qaInsurer, setupQaWorld, TODAY } from "./support";
import { deadlinePolicy } from "./support-ledger";

/**
 * Cross-book visibility (ADR 0021, the fix of QA-03/QA-41): an advisor reads
 * the client of a policy they hold and the policy of a deadline assigned to
 * them, but writes neither; their lists stay their own book; managers are
 * unaffected; another tenant never sees anything. Every check compares the
 * server function's answer with rows the test created as the owner.
 */

const h = setupQaWorld();
const deps = { cursorSecret: CURSOR_SECRET, today: TODAY };
/** A Wednesday far from the other files' dates (deadline windows are relative to it). */
const DAY = "2032-04-07";

function unwrap<T>(result: Result<T>): T {
  if (!result.ok) {
    throw new Error(`expected ok, got ${result.code}`);
  }
  return result.value;
}

function policyInput(insurerId: string, advisorId: string, clientId: string, number: string, premium = 365_000) {
  return {
    insurerId,
    policyNumber: number,
    productLine: "household",
    termKind: "indefinite",
    paymentFrequency: "annual",
    startDate: "2024-03-01",
    currentPeriodStart: "2026-03-01",
    currentPeriodEnd: "2027-02-28",
    endDate: null,
    status: "active",
    endReason: null,
    premiumAnnualMinor: premium,
    vehicleCount: 1,
    advisorId,
    note: "",
    client: { mode: "existing", clientId },
  };
}

/** Advisor A's client "Křížová Dana" with one policy of A's and one held by advisor B. */
async function sharedClient(): Promise<{ insurer: string; clientId: string; policyA: string; policyB: string; numberB: string; name: string }> {
  const w = h.world();
  const owner = h.owner();
  const insurer = await qaInsurer(owner, w.orgX, "Křížová pojišťovna");
  const name = `Křížová ${randomUUID().slice(0, 6)}`;
  const client = await owner.client.create({ data: { orgId: w.orgX, advisorId: w.advisorIdA, kind: "person", displayName: name, email: "dana@example.com" } });
  const policy = (advisorId: string, number: string, premium: bigint) =>
    owner.policy.create({
      data: {
        orgId: w.orgX,
        clientId: client.id,
        insurerId: insurer,
        advisorId,
        productLine: "household",
        policyNumber: number,
        policyKey: canonicalKey(number),
        termKind: "indefinite",
        startDate: new Date("2024-01-01"),
        currentPeriodStart: new Date("2026-01-01"),
        currentPeriodEnd: new Date("2027-01-01"),
        paymentFrequency: "annual",
        premiumAnnualMinor: premium,
        status: "active",
      },
    });
  const tag = randomUUID().slice(0, 6).toUpperCase();
  const a = await policy(w.advisorIdA, `KR-A-${tag}`, 100_000n);
  const b = await policy(w.advisorIdB, `KR-B-${tag}`, 250_000n);
  return { insurer, clientId: client.id, policyA: a.id, policyB: b.id, numberB: b.policyNumber, name };
}

async function clientPages(member: MemberContext): Promise<string[]> {
  const ids: string[] = [];
  let cursor: string | null = null;
  for (let pages = 0; pages < 50; pages += 1) {
    const page: ClientListDto = unwrap(await listClients(h.db(), member, "", cursor, CURSOR_SECRET));
    ids.push(...page.rows.map((row) => row.id));
    cursor = page.nextCursor;
    if (cursor === null) {
      break;
    }
  }
  return ids;
}

describe("cross-book: the client of a policy an advisor holds (ADR 0021)", () => {
  it("advisor B reads the colleague's client through their own policy, with only the policies B may read", async () => {
    const s = await sharedClient();
    const b = h.actors().advisorB;
    const detail = unwrap(await getClientDetail(h.db(), b, s.clientId));
    expect(detail).toMatchObject({ id: s.clientId, name: s.name, advisorId: h.world().advisorIdA, email: "dana@example.com" });
    // The figures and the policy list are B's view: A's policy of the same client stays hidden.
    expect(detail.policies.map((policy) => policy.id)).toEqual([s.policyB]);
    expect(detail).toMatchObject({ policyCount: 1, activePolicyCount: 1, premiumMinor: 250_000 });
    const policy = unwrap(await getPolicyDetail(h.db(), b, s.policyB, TODAY));
    expect(policy).toMatchObject({ id: s.policyB });
    expect(await getPolicyDetail(h.db(), b, s.policyA, TODAY)).toEqual({ ok: false, code: "NOT_FOUND" });
  });

  it("the managers' view of the same client is whole: both policies and the full figures", async () => {
    const s = await sharedClient();
    for (const member of [h.actors().owner, h.actors().manager]) {
      const detail = unwrap(await getClientDetail(h.db(), member, s.clientId));
      expect(detail.policies.map((policy) => policy.id).toSorted()).toEqual([s.policyA, s.policyB].toSorted());
      expect(detail).toMatchObject({ policyCount: 2, activePolicyCount: 2, premiumMinor: 350_000 });
    }
  });

  it("B's lists stay B's book: not in B's client list or client picker, but B's policy is found by the client's name", async () => {
    const s = await sharedClient();
    const b = h.actors().advisorB;
    expect(await clientPages(b)).not.toContain(s.clientId);
    expect(unwrap(await listClients(h.db(), b, s.name, null, CURSOR_SECRET)).rows.map((row) => row.id)).not.toContain(s.clientId);
    expect(unwrap(await lookupClients(h.db(), b, { q: s.name })).map((row) => row.id)).not.toContain(s.clientId);
    const found = unwrap(await listPolicies(h.db(), b, { ...DEFAULT_BOOK_FILTER, insurer: [s.insurer], q: s.name.toLowerCase() }, null, deps));
    expect(found.rows.map((row) => row.id)).toEqual([s.policyB]);
    expect(found.rows[0]).toMatchObject({ clientId: s.clientId, clientName: s.name });
    // A, the client's own advisor, has it in every list.
    expect(await clientPages(h.actors().advisorA)).toContain(s.clientId);
  });

  it("B cannot edit the colleague's client; the row stays unchanged", async () => {
    const s = await sharedClient();
    const b = h.actors().advisorB;
    const fields = { kind: "person", displayName: "Přepsaná", ico: "", email: "", phone: "" };
    // As the form opens it: the client's own advisor kept.
    expect(await updateClient(h.db(), b, { id: s.clientId, version: 1, advisorId: h.world().advisorIdA, client: fields })).toMatchObject({ ok: false, fieldErrors: { advisorId: ["advisor_own"] } });
    // Taking the client over (B's only advisor option): refused, and the row is unchanged.
    const takeOver = await updateClient(h.db(), b, { id: s.clientId, version: 1, advisorId: h.world().advisorIdB, client: fields });
    expect(takeOver.ok).toBe(false);
    expect(await h.owner().client.findUnique({ where: { id: s.clientId }, select: { displayName: true, advisorId: true, version: true } })).toEqual({
      displayName: s.name,
      advisorId: h.world().advisorIdA,
      version: 1,
    });
  });

  it("QA-06: B's refused edit of the colleague's client is not answered as a version conflict", async () => {
    const s = await sharedClient();
    const b = h.actors().advisorB;
    const fields = { kind: "person", displayName: "Přepsaná", ico: "", email: "", phone: "" };
    const takeOver = await updateClient(h.db(), b, { id: s.clientId, version: 1, advisorId: h.world().advisorIdB, client: fields });
    // Version 1 is current: "someone changed it meanwhile, reload" is untrue and sends the user into a reload loop.
    // The caller may read the client (ADR 0021) but not write it: FORBIDDEN or NOT_FOUND.
    expect(takeOver).toMatchObject({ ok: false });
    expect(takeOver).not.toMatchObject({ code: "VERSION_CONFLICT" });
  });

  it("B edits their own policy of the colleague's client and the client stays as it was", async () => {
    const s = await sharedClient();
    const b = h.actors().advisorB;
    const edit = { id: s.policyB, version: 1, policy: policyInput(s.insurer, h.world().advisorIdB, s.clientId, s.numberB, 300_000) };
    expect(await updatePolicy(h.db(), b, edit)).toEqual({ ok: true, value: { id: s.policyB } });
    expect(await h.owner().policy.findUnique({ where: { id: s.policyB }, select: { clientId: true, premiumAnnualMinor: true } })).toEqual({ clientId: s.clientId, premiumAnnualMinor: 300_000n });
    // A new policy for that client is refused to B (only one's own clients).
    const created = await createPolicy(h.db(), b, policyInput(s.insurer, h.world().advisorIdB, s.clientId, `KR-N-${randomUUID().slice(0, 6)}`));
    expect(created).toMatchObject({ ok: false, code: "VALIDATION", fieldErrors: { "client.clientId": ["client_required"] } });
  });

  it("the visibility ends with the policy: once B no longer holds it, the client is gone from B", async () => {
    const s = await sharedClient();
    const b = h.actors().advisorB;
    unwrap(await getClientDetail(h.db(), b, s.clientId));
    await h.owner().policy.update({ where: { id: s.policyB }, data: { advisorId: h.world().advisorIdA } });
    expect(await getClientDetail(h.db(), b, s.clientId)).toEqual({ ok: false, code: "NOT_FOUND" });
  });

  it("another tenant never reads the client or either policy", async () => {
    const s = await sharedClient();
    for (const member of [h.actors().ownerY, h.actors().forged]) {
      expect(await getClientDetail(h.db(), member, s.clientId)).toEqual({ ok: false, code: "NOT_FOUND" });
      expect(await getPolicyDetail(h.db(), member, s.policyB, TODAY)).toEqual({ ok: false, code: "NOT_FOUND" });
      expect(await getPolicyDetail(h.db(), member, s.policyA, TODAY)).toEqual({ ok: false, code: "NOT_FOUND" });
    }
  });
});

describe("cross-book: the policy of a deadline assigned to an advisor (ADR 0021)", () => {
  async function assignedToA(): Promise<{ policyId: string; clientId: string; subjectKey: string }> {
    const w = h.world();
    const insurer = await qaInsurer(h.owner(), w.orgX, "Přidělená pojišťovna");
    const policy = await deadlinePolicy(h.owner(), w.orgX, { advisorId: w.advisorIdB, insurerId: insurer, sendBy: addDays(DAY, 3) });
    const subjectKey = `policy:${policy.id}:${policy.periodEnd}`;
    unwrap(await actOnDeadline(h.db(), h.actors().manager, { kind: "renewal_notice", subjectKey, version: null, action: { op: "assign", assigneeId: w.advisorX } }, DAY));
    const row = await h.owner().policy.findUniqueOrThrow({ where: { id: policy.id }, select: { clientId: true } });
    return { policyId: policy.id, clientId: row.clientId, subjectKey };
  }

  it("the assignee reads the policy and its client, acts on the item, but neither edits the policy nor lists it in the book", async () => {
    const s = await assignedToA();
    const a = h.actors().advisorA;
    const detail = unwrap(await getPolicyDetail(h.db(), a, s.policyId, DAY));
    expect(detail).toMatchObject({ id: s.policyId });
    unwrap(await getClientDetail(h.db(), a, s.clientId));
    const item = (await listDeadlines(h.db(), a, { mine: true }, DAY)).items.find((entry) => entry.policyId === s.policyId);
    expect(item).toMatchObject({ canAct: true, assigneeId: h.world().advisorX });
    // The book and the client list stay A's own.
    const book = unwrap(await listPolicies(h.db(), a, { ...DEFAULT_BOOK_FILTER, q: detail.policyNumber }, null, deps));
    expect(book.rows.map((row) => row.id)).not.toContain(s.policyId);
    expect(await clientPages(a)).not.toContain(s.clientId);
    // Writes: the form refuses, the inline premium edit changes nothing.
    const before = await h.owner().policy.findUniqueOrThrow({ where: { id: s.policyId }, select: { premiumAnnualMinor: true, version: true, advisorId: true } });
    const formEdit = await updatePolicy(h.db(), a, { id: s.policyId, version: before.version, policy: policyInput(detail.insurerId, h.world().advisorIdA, s.clientId, detail.policyNumber, 1) });
    expect(formEdit).toMatchObject({ ok: false });
    const inline = await editPolicyInline(h.db(), a, { id: s.policyId, version: before.version, field: "premium", premiumAnnualMinor: 1 });
    expect(inline.ok).toBe(false);
    expect(await h.owner().policy.findUniqueOrThrow({ where: { id: s.policyId }, select: { premiumAnnualMinor: true, version: true, advisorId: true } })).toEqual(before);
  });

  it("QA-06: the assignee's refused inline premium edit is not answered as a version conflict", async () => {
    const s = await assignedToA();
    const before = await h.owner().policy.findUniqueOrThrow({ where: { id: s.policyId }, select: { version: true } });
    const inline = await editPolicyInline(h.db(), h.actors().advisorA, { id: s.policyId, version: before.version, field: "premium", premiumAnnualMinor: 1 });
    // The version sent is current; the answer must say the caller may not edit, not that the row moved on.
    expect(inline).toMatchObject({ ok: false });
    expect(inline).not.toMatchObject({ code: "VERSION_CONFLICT" });
  });

  it("the other advisor and other tenants gain nothing from the assignment; reassigning ends A's view", async () => {
    const s = await assignedToA();
    const w = h.world();
    expect(await getPolicyDetail(h.db(), h.actors().ownerY, s.policyId, DAY)).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await getClientDetail(h.db(), h.actors().ownerY, s.clientId)).toEqual({ ok: false, code: "NOT_FOUND" });
    // B holds the policy; the assignment to A does not take it away from B.
    unwrap(await getPolicyDetail(h.db(), h.actors().advisorB, s.policyId, DAY));
    const current = await h.owner().deadlineAction.findFirstOrThrow({ where: { orgId: w.orgX, subjectKey: s.subjectKey }, select: { version: true } });
    unwrap(await actOnDeadline(h.db(), h.actors().manager, { kind: "renewal_notice", subjectKey: s.subjectKey, version: current.version, action: { op: "assign", assigneeId: w.managerX } }, DAY));
    expect(await getPolicyDetail(h.db(), h.actors().advisorA, s.policyId, DAY)).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await getClientDetail(h.db(), h.actors().advisorA, s.clientId)).toEqual({ ok: false, code: "NOT_FOUND" });
  });

  it("an advisor cannot assign a colleague's item to themselves to gain the read", async () => {
    const w = h.world();
    const insurer = await qaInsurer(h.owner(), w.orgX);
    const policy = await deadlinePolicy(h.owner(), w.orgX, { advisorId: w.advisorIdB, insurerId: insurer, sendBy: addDays(DAY, 4) });
    const subjectKey = `policy:${policy.id}:${policy.periodEnd}`;
    expect(await actOnDeadline(h.db(), h.actors().advisorA, { kind: "renewal_notice", subjectKey, version: null, action: { op: "assign", assigneeId: w.advisorX } }, DAY)).toEqual({ ok: false, code: "FORBIDDEN" });
    expect(await getPolicyDetail(h.db(), h.actors().advisorA, policy.id, DAY)).toEqual({ ok: false, code: "NOT_FOUND" });
  });

  it("QA-43: in SQL, an advisor cannot write a deadline action on a colleague's policy to read that policy and its client", async () => {
    const w = h.world();
    const insurer = await qaInsurer(h.owner(), w.orgX);
    const policy = await deadlinePolicy(h.owner(), w.orgX, { advisorId: w.advisorIdB, insurerId: insurer, sendBy: addDays(DAY, 5) });
    const { clientId } = await h.owner().policy.findUniqueOrThrow({ where: { id: policy.id }, select: { clientId: true } });
    // The policy id is known to A, e.g. from an exception of B's book assigned to A (exceptions show their policy).
    const outcome = await h.attempt(w.advisorX, w.orgX, async (tx) => {
      await tx.deadlineAction.create({
        data: { orgId: w.orgX, kind: "renewal_notice", subjectKey: `policy:${policy.id}:${policy.periodEnd}`, dueOn: new Date(`${DAY}T00:00:00Z`), policyId: policy.id, advisorId: w.advisorIdA, assigneeId: w.advisorX },
      });
      return {
        policy: await tx.policy.count({ where: { id: policy.id } }),
        client: await tx.client.count({ where: { id: clientId } }),
      };
    });
    // Writes stay own-book only (ADR 0021): either the insert is refused, or it grants no read.
    const gained = outcome.ok ? outcome.value : { policy: 0, client: 0 };
    expect(gained).toEqual({ policy: 0, client: 0 });
  });
});
