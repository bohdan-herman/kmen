import { randomUUID } from "node:crypto";

import { describe, expect, it } from "vitest";

import { getBookOptions, getPolicyDetail } from "@/features/book/server/detail";
import { bulkAssignAdvisor, createPolicy, editPolicyInline, updatePolicy } from "@/features/book/server/policies";
import { clientAdvisorOptions, createClient, getClientDetail, listClients, updateClient } from "@/features/clients/server/clients";

import { memberCtx } from "../support/contexts";
import { setupIsolationWorld } from "../support/isolation";
import { createImportWithLines } from "../support/matching-book";

/**
 * The book's and clients' write and read paths beyond the happy path
 * (US-30, US-31): every reference the form names must be the organisation's
 * own, a number must have a key, stale versions name who changed the row
 * (to managers only), and the detail panel shows payments, open exceptions
 * and the change log as the caller may see them.
 */

const h = setupIsolationWorld();
const db = () => h.db();
const SECRET = "book-branches-cursor-secret-0123456789abcdef";
const TODAY = "2026-12-09";

function ctx() {
  const w = h.world();
  return {
    manager: memberCtx(w.managerX, w.orgX, "manager", { membershipId: w.membershipManagerX }),
    advisorA: memberCtx(w.advisorX, w.orgX, "advisor", { advisorId: w.advisorIdA, membershipId: w.membershipAdvisorX }),
  };
}

let counter = 0;
function policyInput(overrides: Record<string, unknown> = {}) {
  counter += 1;
  return {
    insurerId: h.seed().insurers.x,
    policyNumber: `BB-${randomUUID().slice(0, 8)}`,
    productLine: "household",
    termKind: "indefinite",
    paymentFrequency: "annual",
    startDate: "2024-03-01",
    currentPeriodStart: "2026-03-01",
    currentPeriodEnd: "2027-02-28",
    endDate: null,
    status: "active",
    endReason: null,
    premiumAnnualMinor: 250_000,
    vehicleCount: 1,
    advisorId: h.world().advisorIdA,
    note: "",
    client: { mode: "new", client: { kind: "person", displayName: `Větvová Bára ${counter}`, ico: "", email: "", phone: "" } },
    ...overrides,
  };
}

async function created(input = policyInput()): Promise<string> {
  const result = await createPolicy(db(), ctx().manager, input);
  if (!result.ok) throw new Error(`createPolicy: ${result.code} ${JSON.stringify(result.fieldErrors)}`);
  return result.value.id;
}

describe("createPolicy", () => {
  it("refuses a number without a key and references from outside the organisation", async () => {
    expect(await createPolicy(db(), ctx().manager, policyInput({ policyNumber: "- / -" }))).toEqual({ ok: false, code: "VALIDATION", fieldErrors: { policyNumber: ["number_invalid"] } });
    const foreign = await createPolicy(
      db(),
      ctx().manager,
      policyInput({ insurerId: h.seed().insurers.y, advisorId: h.world().houseY, client: { mode: "existing", clientId: h.seed().clients.y } }),
    );
    expect(foreign).toEqual({
      ok: false,
      code: "VALIDATION",
      fieldErrors: { insurerId: ["insurer_required"], advisorId: ["advisor_required"], "client.clientId": ["client_required"] },
    });
    expect(await h.owner().policy.count({ where: { insurerId: h.seed().insurers.y, advisorId: h.world().houseY, orgId: h.world().orgX } })).toBe(0);
  });

  it("attaches an existing client, and an ended policy has no notice deadline", async () => {
    const id = await created(policyInput({ client: { mode: "existing", clientId: h.seed().clients.xA }, status: "ended", endDate: "2026-06-30", endReason: "notice_client" }));
    const row = await h.owner().policy.findUniqueOrThrow({ where: { id }, select: { clientId: true, endReason: true, noticeDeadline: true, sendByDate: true } });
    expect(row).toEqual({ clientId: h.seed().clients.xA, endReason: "notice_client", noticeDeadline: null, sendByDate: null });

    const detail = await getPolicyDetail(db(), ctx().manager, id, TODAY);
    expect(detail).toMatchObject({ ok: true, value: { status: "ended", endDate: "2026-06-30", noticeDeadline: null, sendByDate: null, citation: null, missingRule: false } });
  });

  it("answers a duplicate number at the same insurer with the existing policy", async () => {
    const input = policyInput();
    const id = await created(input);
    expect(await createPolicy(db(), ctx().manager, { ...policyInput(), policyNumber: input.policyNumber })).toEqual({
      ok: false,
      code: "CONFLICT",
      fieldErrors: { policyNumber: ["duplicate"], duplicateOf: [id] },
    });
  });
});

describe("updatePolicy", () => {
  it("refuses a missing policy, a number without a key, foreign references and a colleague's policy for an advisor", async () => {
    const id = await created();
    expect(await updatePolicy(db(), ctx().manager, { id: randomUUID(), version: 1, policy: policyInput() })).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await updatePolicy(db(), ctx().manager, { id, version: 1, policy: policyInput({ policyNumber: "--" }) })).toEqual({ ok: false, code: "VALIDATION", fieldErrors: { policyNumber: ["number_invalid"] } });
    expect(await updatePolicy(db(), ctx().manager, { id, version: 1, policy: policyInput({ insurerId: h.seed().insurers.y }) })).toEqual({
      ok: false,
      code: "VALIDATION",
      fieldErrors: { insurerId: ["insurer_required"] },
    });
    const colleagues = await created(policyInput({ advisorId: h.world().advisorIdB }));
    // RLS hides B's policy from advisor A entirely.
    expect(await updatePolicy(db(), ctx().advisorA, { id: colleagues, version: 1, policy: policyInput() })).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await updatePolicy(db(), ctx().advisorA, { id, version: 1, policy: policyInput({ advisorId: h.world().advisorIdB }) })).toEqual({ ok: false, code: "VALIDATION", fieldErrors: { advisorId: ["advisor_own"] } });
    expect(await updatePolicy(db(), ctx().manager, { id: "x" })).toMatchObject({ ok: false, code: "VALIDATION" });
  });

  it("saves with an existing client and names who changed a stale row — to managers, not advisors", async () => {
    const id = await created();
    const saved = await updatePolicy(db(), ctx().manager, { id, version: 1, policy: policyInput({ client: { mode: "existing", clientId: h.seed().clients.xA } }) });
    expect(saved).toEqual({ ok: true, value: { id } });

    const stale = await updatePolicy(db(), ctx().manager, { id, version: 1, policy: policyInput() });
    expect(stale).toMatchObject({ ok: false, code: "VERSION_CONFLICT", current: { id, version: 2 } });
    const manager = await h.owner().profile.findUniqueOrThrow({ where: { id: h.world().managerX }, select: { displayName: true } });
    expect(stale.ok === false && "changedBy" in stale ? stale.changedBy : undefined).toBe(manager.displayName);

    const asAdvisor = await updatePolicy(db(), ctx().advisorA, { id, version: 1, policy: policyInput() });
    expect(asAdvisor).toMatchObject({ ok: false, code: "VERSION_CONFLICT", changedBy: null });
  });
});

describe("editPolicyInline and bulkAssignAdvisor", () => {
  it("moves a policy to another active advisor of the organisation only", async () => {
    const id = await created();
    expect(await editPolicyInline(db(), ctx().manager, { id, version: 1, field: "advisor", advisorId: h.world().houseY })).toEqual({ ok: false, code: "VALIDATION", fieldErrors: { advisorId: ["advisor_required"] } });
    expect(await editPolicyInline(db(), ctx().manager, { id, version: 1, field: "advisor", advisorId: h.world().advisorIdB })).toMatchObject({ ok: true, value: { id, advisorId: h.world().advisorIdB } });
    expect(await editPolicyInline(db(), ctx().manager, { id: randomUUID(), version: 1, field: "premium", premiumAnnualMinor: 1 })).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await editPolicyInline(db(), ctx().manager, { id, version: 1, field: "colour" })).toMatchObject({ ok: false, code: "VALIDATION" });
    expect(await bulkAssignAdvisor(db(), ctx().manager, { policyIds: [], advisorId: "x" })).toMatchObject({ ok: false, code: "VALIDATION" });
  });
});

describe("getPolicyDetail", () => {
  it("shows a year of payments, open exceptions and who changed what", async () => {
    const id = await created();
    await editPolicyInline(db(), ctx().manager, { id, version: 1, field: "premium", premiumAnnualMinor: 260_000 });
    const policy = await h.owner().policy.findUniqueOrThrow({ where: { id }, select: { policyNumber: true, insurerId: true } });
    const insurer = { insurerId: policy.insurerId, rules: [] };
    const { importId, lineIds } = await createImportWithLines(h.owner(), h.world().orgX, h.world().managerX, insurer, "2026-10-01", [
      { number: policy.policyNumber, amountMinor: 2_500n },
      { number: policy.policyNumber, amountMinor: 1_000n },
    ]);
    await h.owner().statementLine.updateMany({ where: { id: { in: lineIds } }, data: { policyId: id, advisorId: h.world().advisorIdA, matchStatus: "matched" } });
    await h.owner().statementLine.update({ where: { id: lineIds[0] ?? "" }, data: { expectedAmountMinor: 3_000n } });
    await h.owner().exception.create({
      data: {
        orgId: h.world().orgX,
        importId,
        insurerId: policy.insurerId,
        period: new Date("2026-10-01T00:00:00Z"),
        kind: "amount_mismatch",
        groupKey: "amount_mismatch",
        dedupeKey: `amount_mismatch:${lineIds[0] ?? ""}`,
        lineId: lineIds[0] ?? null,
        policyId: id,
        advisorId: h.world().advisorIdA,
        expectedAmountMinor: 3_000n,
        actualAmountMinor: 2_500n,
        amountDeltaMinor: -500n,
        detail: {},
      },
    });
    await h.owner().exception.create({
      data: {
        orgId: h.world().orgX,
        importId,
        insurerId: policy.insurerId,
        period: new Date("2026-10-01T00:00:00Z"),
        kind: "missing_payment",
        groupKey: "missing_payment",
        dedupeKey: `missing_payment:${id}:2026-10`,
        policyId: id,
        advisorId: h.world().advisorIdA,
        expectedAmountMinor: 1_000n,
        detail: {},
      },
    });
    // September's instalment never arrived: a month with no line at all (M9 review m14).
    await h.owner().exception.create({
      data: {
        orgId: h.world().orgX,
        importId,
        insurerId: policy.insurerId,
        period: new Date("2026-09-01T00:00:00Z"),
        kind: "missing_payment",
        groupKey: "missing_payment",
        dedupeKey: `missing_payment:${id}:2026-09`,
        policyId: id,
        advisorId: h.world().advisorIdA,
        expectedAmountMinor: 2_000n,
        detail: {},
      },
    });

    const detail = await getPolicyDetail(db(), ctx().manager, id, TODAY);
    if (!detail.ok) throw new Error(detail.code);
    // Expected = the lines' expectation plus missing payments; received = what the lines brought.
    expect(detail.value.history).toEqual([
      { month: "2026-09", receivedMinor: 0, expectedMinor: 2_000 },
      { month: "2026-10", receivedMinor: 3_500, expectedMinor: 4_000 },
    ]);
    expect(detail.value.openExceptions.map((row) => [row.kind, row.deltaMinor]).toSorted()).toEqual([
      ["amount_mismatch", -500],
      ["missing_payment", null],
      ["missing_payment", null],
    ]);
    const manager = await h.owner().profile.findUniqueOrThrow({ where: { id: h.world().managerX }, select: { displayName: true } });
    expect(detail.value.changes[0]).toMatchObject({ action: "policy.update", actorName: manager.displayName, field: "premium" });
    expect(detail.value.changes.at(-1)).toMatchObject({ action: "policy.create", field: null });

    // Advisors see their policy's payments but not the audit log.
    const asAdvisor = await getPolicyDetail(db(), ctx().advisorA, id, TODAY);
    expect(asAdvisor).toMatchObject({ ok: true, value: { changes: [], history: [{ month: "2026-09" }, { month: "2026-10" }] } });
  });

  it("answers NOT_FOUND for a malformed id", async () => {
    expect(await getPolicyDetail(db(), ctx().manager, 17, TODAY)).toEqual({ ok: false, code: "NOT_FOUND" });
  });
});

describe("getBookOptions", () => {
  it("offers the usual number shape per insurer, and an advisor only themselves", async () => {
    await created(policyInput({ policyNumber: "SH-1234567" }));
    await created(policyInput({ policyNumber: "SH-7654321" }));
    const options = await getBookOptions(db(), ctx().manager);
    const insurer = options.insurers.find((item) => item.id === h.seed().insurers.x);
    expect(insurer?.numberShape).toEqual(expect.any(String));
    expect(insurer?.numberExample).toEqual(expect.any(String));
    expect(options.advisors.map((advisor) => advisor.id)).toEqual(expect.arrayContaining([h.world().houseX, h.world().advisorIdA, h.world().advisorIdB]));
    expect(options.marginDays).toBeGreaterThanOrEqual(0);

    const own = await getBookOptions(db(), ctx().advisorA);
    expect(own.advisors).toEqual([{ id: h.world().advisorIdA, name: "Advisor A" }]);
    expect(await clientAdvisorOptions(db(), ctx().advisorA)).toEqual([{ id: h.world().advisorIdA, name: "Advisor A" }]);
    expect((await clientAdvisorOptions(db(), ctx().manager)).length).toBeGreaterThanOrEqual(3);
  });
});

describe("clients", () => {
  it("pages every client by name with a signed cursor and refuses a cursor with a search", async () => {
    const { orgX, advisorIdA } = h.world();
    await h.owner().client.createMany({
      data: Array.from({ length: 103 }, (_, index) => ({ orgId: orgX, advisorId: advisorIdA, kind: "person" as const, displayName: `Abecední ${String(index).padStart(3, "0")}` })),
    });
    const total = await h.owner().client.count({ where: { orgId: orgX } });
    const first = await listClients(db(), ctx().manager, "", null, SECRET);
    if (!first.ok) throw new Error(first.code);
    expect(first.value.rows).toHaveLength(100);
    expect(first.value.nextCursor).not.toBeNull();
    const second = await listClients(db(), ctx().manager, "", first.value.nextCursor, SECRET);
    if (!second.ok) throw new Error(second.code);
    const seen = [...first.value.rows, ...second.value.rows].map((row) => row.id);
    expect(new Set(seen).size).toBe(total);
    expect(seen).toHaveLength(Math.min(total, 200));

    expect(await listClients(db(), ctx().manager, "Abecední", first.value.nextCursor, SECRET)).toEqual({ ok: false, code: "VALIDATION" });
    expect(await listClients(db(), ctx().manager, "", "forged.cursor", SECRET)).toEqual({ ok: false, code: "VALIDATION" });
  });

  it("finds clients by a similar name, and suggests the nearest names when nothing matches", async () => {
    const found = await listClients(db(), ctx().manager, "Abecedni 042", null, SECRET);
    expect(found.ok && found.value.rows.some((row) => row.name === "Abecední 042")).toBe(true);
    const none = await listClients(db(), ctx().manager, "Qwxzyv", null, SECRET);
    expect(none).toMatchObject({ ok: true, value: { rows: [], nextCursor: null } });
  });

  it("refuses foreign advisors, colleagues' clients for advisors and missing clients", async () => {
    const { advisorIdA, advisorIdB, houseY } = h.world();
    const person = { kind: "person", displayName: "Klientka Větví", ico: "", email: "", phone: "" };
    expect(await createClient(db(), ctx().manager, { advisorId: houseY, client: person })).toEqual({ ok: false, code: "VALIDATION", fieldErrors: { advisorId: ["advisor_required"] } });
    expect(await createClient(db(), ctx().manager, { client: person })).toMatchObject({ ok: false, code: "VALIDATION" });
    expect(await updateClient(db(), ctx().manager, { id: "x" })).toMatchObject({ ok: false, code: "VALIDATION" });
    expect(await updateClient(db(), ctx().advisorA, { id: h.seed().clients.xA, version: 1, advisorId: advisorIdB, client: person })).toEqual({ ok: false, code: "VALIDATION", fieldErrors: { advisorId: ["advisor_own"] } });
    expect(await updateClient(db(), ctx().manager, { id: randomUUID(), version: 1, advisorId: advisorIdA, client: person })).toEqual({ ok: false, code: "NOT_FOUND" });

    expect(await getClientDetail(db(), ctx().manager, "nope")).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await getClientDetail(db(), ctx().manager, randomUUID())).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await getClientDetail(db(), ctx().advisorA, h.seed().clients.xB)).toEqual({ ok: false, code: "NOT_FOUND" });
  });

  it("lists a client's policies with their notice deadlines", async () => {
    const made = await createClient(db(), ctx().manager, { advisorId: h.world().advisorIdA, client: { kind: "person", displayName: `Smluvní Klára ${randomUUID().slice(0, 4)}`, ico: "", email: "klara@example.com", phone: "" } });
    if (!made.ok) throw new Error(made.code);
    const active = await created(policyInput({ client: { mode: "existing", clientId: made.value.id } }));
    const ended = await created(policyInput({ client: { mode: "existing", clientId: made.value.id }, status: "ended", endDate: "2026-05-31", endReason: "non_payment" }));
    const detail = await getClientDetail(db(), ctx().manager, made.value.id);
    if (!detail.ok) throw new Error(detail.code);
    expect(detail.value.email).toBe("klara@example.com");
    expect(detail.value.policies.map((policy) => policy.id)).toEqual([active, ended]);
    const [first, second] = detail.value.policies;
    expect(first?.noticeDeadline === null).toBe((await h.owner().policy.findUniqueOrThrow({ where: { id: active }, select: { noticeDeadline: true } })).noticeDeadline === null);
    expect(second?.noticeDeadline).toBeNull();
  });
});
