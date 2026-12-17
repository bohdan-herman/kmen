import { beforeAll, describe, expect, it } from "vitest";

import { exportClaims } from "@/features/matching/server/claims";
import {
  assignExceptions,
  confirmSuggestedMatches,
  createRuleFromGroup,
  matchLineManually,
  reopenExceptions,
  resolveExceptions,
  searchPolicies,
  snoozeExceptions,
} from "@/features/matching/server/decisions";
import { getExceptionDetail } from "@/features/matching/server/exception-detail";
import { getGroupPage, getInbox, GROUP_PREVIEW } from "@/features/matching/server/inbox";
import { ruleGroupKey } from "@/features/matching/suggest-rules";
import type { ExceptionKind } from "@/server/db/generated/client";

import { memberCtx } from "../support/contexts";
import { setupIsolationWorld } from "../support/isolation";
import { type BookInsurer, createImportWithLines, createInsurer, createPolicy } from "../support/matching-book";

/**
 * The exceptions inbox against real Postgres through RLS (US-21…24,
 * T-IN-05, T-OUT-02, T-R-01): grouping and keyset pages, versioned bulk
 * decisions with conflicts, the assignee's narrower rights, the closed
 * period, rules from a group, suggestions, manual matches and the claim
 * list CSV. Every scenario uses its own month so the seed rows stay apart.
 */
const h = setupIsolationWorld();

const manager = () => memberCtx(h.world().managerX, h.world().orgX, "manager");
const owner = () => memberCtx(h.world().ownerX, h.world().orgX, "owner");
const advisorA = () => memberCtx(h.world().advisorX, h.world().orgX, "advisor", { advisorId: h.world().advisorIdA });
const advisorB = () => memberCtx(h.world().advisorBX, h.world().orgX, "advisor", { advisorId: h.world().advisorIdB });
const strangerY = () => memberCtx(h.world().ownerY, h.world().orgY, "owner");

let insurer: BookInsurer;
let policyA: string;
let policyB: string;

interface ExceptionInput {
  month: string;
  kind: ExceptionKind;
  groupKey: string;
  lineNumber?: string;
  policyId?: string | null;
  advisorId?: string;
  expected?: bigint;
  actual?: bigint;
  delta?: bigint;
  detail?: object;
  assigneeId?: string;
  clientName?: string;
}

/** One exception on a line of its own import (owner access: fixtures only). */
async function exception(input: ExceptionInput): Promise<{ id: string; lineId: string; importId: string }> {
  const { importId, lineIds } = await createImportWithLines(
    h.owner(),
    h.world().orgX,
    h.world().managerX,
    insurer,
    input.month,
    [{ number: input.lineNumber ?? `INB-${Math.random().toString(36).slice(2, 10)}`, amountMinor: input.actual ?? 10_000n, clientName: input.clientName ?? "Novotná Eva" }],
    "received",
  );
  const lineId = lineIds[0] ?? "";
  const row = await h.owner().exception.create({
    data: {
      orgId: h.world().orgX,
      importId,
      insurerId: insurer.insurerId,
      period: new Date(`${input.month}T00:00:00Z`),
      kind: input.kind,
      groupKey: input.groupKey,
      dedupeKey: `${input.kind}:${lineId}`,
      lineId,
      policyId: input.policyId === undefined ? policyA : input.policyId,
      advisorId: input.advisorId ?? h.world().advisorIdA,
      assigneeId: input.assigneeId ?? null,
      expectedAmountMinor: input.expected ?? null,
      actualAmountMinor: input.actual ?? null,
      amountDeltaMinor: input.delta ?? null,
      detail: input.detail ?? {},
    },
  });
  return { id: row.id, lineId, importId };
}

async function current(id: string) {
  return h.owner().exception.findUniqueOrThrow({ where: { id } });
}

beforeAll(async () => {
  insurer = await createInsurer(h.owner(), h.world().orgX, "INB");
  policyA = await createPolicy(h.owner(), h.world().orgX, insurer, { number: "INB-1001", clientName: "Novotná Eva", advisorId: h.world().advisorIdA, start: "2024-01-01", premiumAnnualMinor: 1_200_000n });
  policyB = await createPolicy(h.owner(), h.world().orgX, insurer, { number: "INB-2002", clientName: "Kučera Jan", advisorId: h.world().advisorIdB, start: "2024-01-01", premiumAnnualMinor: 600_000n });
});

describe("inbox queries", () => {
  it("groups open exceptions with counts and money, pages each group by keyset and filters", async () => {
    const month = "2025-01-01";
    for (let index = 0; index < GROUP_PREVIEW + 3; index += 1) {
      await exception({ month, kind: "missing_payment", groupKey: "missing_payment", expected: 31_840n });
    }
    await exception({ month, kind: "amount_mismatch", groupKey: "amount_mismatch", expected: 20_000n, actual: 15_000n, delta: -5_000n });
    await exception({ month, kind: "duplicate_line", groupKey: "duplicate_line", policyId: policyB, advisorId: h.world().advisorIdB, clientName: "Kučera Jan" });

    const inbox = await getInbox(h.db(), manager(), { period: "2025-01" });
    if (!inbox.ok) throw new Error(inbox.code);
    expect(inbox.value.openCount).toBe(GROUP_PREVIEW + 5);
    expect(inbox.value.missingMinor).toBe(31_840 * (GROUP_PREVIEW + 3));
    expect(inbox.value.groups.map((group) => [group.groupKey, group.count])).toEqual([
      ["missing_payment", GROUP_PREVIEW + 3],
      ["amount_mismatch", 1],
      ["duplicate_line", 1],
    ]);
    const missing = inbox.value.groups[0];
    expect(missing?.rows).toHaveLength(GROUP_PREVIEW);
    expect(missing?.moneyMinor).toBe(-31_840 * (GROUP_PREVIEW + 3));
    expect(inbox.value.groups[1]?.moneyMinor).toBe(-5_000);

    const page = await getGroupPage(h.db(), manager(), { orgId: h.world().orgX, period: "2025-01", groupKey: "missing_payment", after: missing?.nextAfter });
    if (!page.ok) throw new Error(page.code);
    expect(page.value.rows).toHaveLength(3);
    expect(page.value.nextAfter).toBeNull();
    expect(new Set([...(missing?.rows ?? []), ...page.value.rows].map((row) => row.id)).size).toBe(GROUP_PREVIEW + 3);

    const searched = await getInbox(h.db(), manager(), { period: "2025-01", q: "kučera" });
    expect(searched.ok && searched.value.groups.map((group) => group.groupKey)).toEqual(["duplicate_line"]);
    const byAdvisor = await getInbox(h.db(), manager(), { period: "2025-01", advisor: h.world().advisorIdB });
    expect(byAdvisor.ok && byAdvisor.value.openCount).toBe(1);
  });

  it("shows advisors their own book and what is assigned to them, and only managers the imports facts", async () => {
    const month = "2025-02-01";
    await exception({ month, kind: "missing_payment", groupKey: "missing_payment", expected: 1_000n });
    await exception({ month, kind: "missing_payment", groupKey: "missing_payment", expected: 1_000n, policyId: policyB, advisorId: h.world().advisorIdB });
    await exception({ month, kind: "missing_payment", groupKey: "missing_payment", expected: 1_000n, assigneeId: h.world().advisorBX });

    const forA = await getInbox(h.db(), advisorA(), { period: "2025-02" });
    const forB = await getInbox(h.db(), advisorB(), { period: "2025-02" });
    if (!forA.ok || !forB.ok) throw new Error("inbox");
    expect(forA.value.openCount).toBe(2);
    expect(forB.value.openCount).toBe(2);
    expect(forA.value.isManager).toBe(false);
    expect(forA.value.filters.assignees).toEqual([]);
    expect(forA.value.groups[0]?.rows.every((row) => !row.canDecide)).toBe(true);
    expect(forB.value.groups[0]?.rows.filter((row) => row.canDecide)).toHaveLength(1);
  });

  it("names the client as the book does on a matched line, and as printed on an unknown number (M9 review m17)", async () => {
    const month = "2025-05-01";
    await exception({ month, kind: "amount_mismatch", groupKey: "amount_mismatch", clientName: "NOVOTNA EVA", expected: 10_000n, actual: 9_000n, delta: -1_000n });
    await exception({ month, kind: "unknown_policy", groupKey: "unknown_policy", clientName: "Svoboda Ivo" });
    const inbox = await getInbox(h.db(), manager(), { period: "2025-05" });
    if (!inbox.ok) throw new Error(inbox.code);
    expect(inbox.value.groups.map((group) => [group.groupKey, group.rows.map((row) => row.clientName)])).toEqual([
      ["amount_mismatch", ["Novotná Eva"]],
      ["unknown_policy", ["Svoboda Ivo"]],
    ]);
  });

  it("explains one exception with its policy history, and hides another tenant's", async () => {
    const created = await exception({ month: "2025-03-01", kind: "missing_payment", groupKey: "missing_payment", expected: 10_000n, detail: { basis: "renewal", rateBp: 1_000, baseMinor: 100_000, policyYear: 2, frequency: "monthly", expectedMinor: 10_000 } });
    const detail = await getExceptionDetail(h.db(), manager(), { orgId: h.world().orgX, id: created.id });
    if (!detail.ok) throw new Error(detail.code);
    expect(detail.value.explanation.sentences[0]?.key).toBe("explain.missing.renewal");
    expect(detail.value.explanation.deltaMinor).toBe(-10_000);
    expect(detail.value.history.map((month) => month.month)).toEqual(["2024-11", "2024-12", "2025-01", "2025-02", "2025-03"]);
    expect(detail.value.policy?.number).toBe("INB-1001");
    expect(detail.value.canDecide).toBe(true);
    // The parsed values travel with the raw cells, so the source block reads them as parsed (M9 review M2).
    expect(detail.value.line).toMatchObject({ lineId: created.lineId, lineDate: "2025-03-01", premiumBaseMinor: null });

    expect(await getExceptionDetail(h.db(), strangerY(), { orgId: h.world().orgY, id: created.id })).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await getExceptionDetail(h.db(), strangerY(), { orgId: h.world().orgX, id: created.id })).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await getExceptionDetail(h.db(), advisorB(), { orgId: h.world().orgX, id: created.id })).toEqual({ ok: false, code: "NOT_FOUND" });
  });

  it("marks only a due, unpaid instalment as missing in the payment history (M9 review M6)", async () => {
    const annual = await createPolicy(h.owner(), h.world().orgX, insurer, { number: "INB-3003", clientName: "Roční Hana", advisorId: h.world().advisorIdA, start: "2024-07-01", frequency: "annual", premiumAnnualMinor: 240_000n });
    // June's payment arrived under a number the book does not know, with this policy as the candidate.
    await exception({ month: "2025-06-01", kind: "unknown_policy", groupKey: "unknown_policy", policyId: annual });
    const missing = await exception({ month: "2025-07-01", kind: "missing_payment", groupKey: "missing_payment", policyId: annual, expected: 24_000n });
    const detail = await getExceptionDetail(h.db(), manager(), { orgId: h.world().orgX, id: missing.id });
    if (!detail.ok) throw new Error(detail.code);
    expect(detail.value.history.map(({ month, paidMinor, expected, elsewhere }) => [month, paidMinor, expected, elsewhere])).toEqual([
      ["2025-03", null, false, false],
      ["2025-04", null, false, false],
      ["2025-05", null, false, false],
      ["2025-06", null, false, true],
      ["2025-07", null, true, false],
    ]);
  });

  it("explains an advisor's exception on a line they cannot read from the exception's own record, never as still matching (M9 review M9)", async () => {
    const reason = { step: "suggestion", raw: "INB 1001", key: "INB1001", rulesVersion: 1, candidatePolicyId: policyA, nameScore: 0.9, runnerUpScore: null, premiumBaseMinor: null, instalmentMinor: 10_000 };
    const suggested = await exception({ month: "2025-04-01", kind: "suggested_match", groupKey: "suggested_match", detail: reason });
    const bare = await exception({ month: "2025-04-01", kind: "unknown_policy", groupKey: "unknown_policy" });
    // The unmatched line carries no advisor, so RLS hides it from advisor A.
    expect(await h.owner().statementLine.findUniqueOrThrow({ where: { id: suggested.lineId }, select: { advisorId: true } })).toEqual({ advisorId: null });

    const forA = await getExceptionDetail(h.db(), advisorA(), { orgId: h.world().orgX, id: suggested.id });
    if (!forA.ok) throw new Error(forA.code);
    expect(forA.value.line).toBeNull();
    expect(forA.value.explanation.sentences.map((sentence) => sentence.key)).toEqual(["explain.unknownNumber", "explain.nameSuggestion"]);
    const bareForA = await getExceptionDetail(h.db(), advisorA(), { orgId: h.world().orgX, id: bare.id });
    expect(bareForA.ok && bareForA.value.explanation.sentences.map((sentence) => sentence.key)).toEqual(["explain.lineHidden"]);
  });
});

describe("resolving", () => {
  it("resolves at the versions seen and returns the rows changed in the meantime as conflicts", async () => {
    const month = "2025-04-01";
    const rows = await Promise.all([1, 2, 3].map(() => exception({ month, kind: "missing_payment", groupKey: "missing_payment", expected: 5_000n })));
    const [first, second, third] = rows;
    if (first === undefined || second === undefined || third === undefined) throw new Error("fixtures");
    // Someone else resolved the second one first.
    expect(await resolveExceptions(h.db(), owner(), { orgId: h.world().orgX, items: [{ id: second.id, version: 1 }], resolution: "written_off" })).toMatchObject({ ok: true, value: { updated: [{ id: second.id, version: 2 }] } });

    const result = await resolveExceptions(h.db(), manager(), {
      orgId: h.world().orgX,
      items: rows.map((row) => ({ id: row.id, version: 1 })),
      resolution: "claim_raised",
      note: "=HYPERLINK(\"x\")",
    });
    if (!result.ok) throw new Error(result.code);
    expect(result.value.updated.map((item) => item.id).sort()).toEqual([first.id, third.id].sort());
    expect(result.value.conflicts).toEqual([{ id: second.id, current: { status: "resolved", version: 2, changedBy: expect.any(String) } }]);
    expect(await current(first.id)).toMatchObject({ status: "resolved", resolution: "claim_raised", version: 2, resolvedById: h.world().managerX });
    expect(await current(second.id)).toMatchObject({ resolution: "written_off" });
    expect(await h.owner().auditEvent.findFirst({ where: { action: "exceptions.resolve", actorId: h.world().managerX }, orderBy: { createdAt: "desc" } })).toMatchObject({ detail: { count: 2, resolution: "claim_raised" } });

    // Undo reopens only what the caller resolved, at the versions the resolve returned.
    const undone = await reopenExceptions(h.db(), manager(), { orgId: h.world().orgX, items: [...result.value.updated, { id: second.id, version: 2 }] });
    if (!undone.ok) throw new Error(undone.code);
    expect(undone.value.updated).toHaveLength(2);
    expect(undone.value.conflicts.map((conflict) => conflict.id)).toEqual([second.id]);
    expect(await current(first.id)).toMatchObject({ status: "open", resolution: null, note: null, version: 3 });
  });

  it("lets an advisor decide only what is assigned to them (T-IN-05)", async () => {
    const month = "2025-05-01";
    const assigned = await exception({ month, kind: "missing_payment", groupKey: "missing_payment", expected: 1_000n, assigneeId: h.world().advisorX });
    const own = await exception({ month, kind: "missing_payment", groupKey: "missing_payment", expected: 1_000n });
    const result = await resolveExceptions(h.db(), advisorA(), {
      orgId: h.world().orgX,
      items: [
        { id: assigned.id, version: 1 },
        { id: own.id, version: 1 },
      ],
      resolution: "not_an_issue",
    });
    if (!result.ok) throw new Error(result.code);
    expect(result.value.updated.map((item) => item.id)).toEqual([assigned.id]);
    expect(result.value.conflicts).toEqual([{ id: own.id, current: { status: "open", version: 1, changedBy: null } }]);
    expect(await current(own.id)).toMatchObject({ status: "open", version: 1 });

    // Assigning, snoozing, confirming and rules are managers' decisions.
    expect(await assignExceptions(h.db(), advisorA(), { orgId: h.world().orgX, ids: [own.id], assigneeId: h.world().advisorX })).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await snoozeExceptions(h.db(), advisorA(), { orgId: h.world().orgX, ids: [own.id], until: "2099-01-01" })).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await confirmSuggestedMatches(h.db(), advisorA(), { orgId: h.world().orgX, ids: [own.id] })).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await createRuleFromGroup(h.db(), advisorA(), { orgId: h.world().orgX, groupKey: "missing_payment", expectedCount: 1 })).toEqual({ ok: false, code: "NOT_FOUND" });
  });

  it("refuses changes in a closed period", async () => {
    const month = "2025-06-01";
    const created = await exception({ month, kind: "missing_payment", groupKey: "missing_payment", expected: 1_000n });
    await h.owner().period.create({ data: { orgId: h.world().orgX, month: new Date(`${month}T00:00:00Z`), status: "closed", closedAt: new Date(), closedById: h.world().ownerX } });
    expect(await resolveExceptions(h.db(), manager(), { orgId: h.world().orgX, items: [{ id: created.id, version: 1 }], resolution: "written_off" })).toEqual({ ok: false, code: "PERIOD_CLOSED" });
    expect(await assignExceptions(h.db(), manager(), { orgId: h.world().orgX, ids: [created.id], assigneeId: null })).toEqual({ ok: false, code: "PERIOD_CLOSED" });
    const inbox = await getInbox(h.db(), manager(), { period: "2025-06" });
    expect(inbox.ok && inbox.value.periodClosed).toBe(true);
  });

  it("rejects oversized and malformed bulk input and other tenants", async () => {
    const created = await exception({ month: "2025-07-01", kind: "missing_payment", groupKey: "missing_payment", expected: 1_000n });
    const items = Array.from({ length: 1_001 }, () => ({ id: created.id, version: 1 }));
    expect(await resolveExceptions(h.db(), manager(), { orgId: h.world().orgX, items, resolution: "written_off" })).toEqual({ ok: false, code: "VALIDATION" });
    expect(await resolveExceptions(h.db(), manager(), { orgId: h.world().orgX, items: [{ id: created.id, version: 1 }], resolution: "matched" })).toEqual({ ok: false, code: "VALIDATION" });
    expect(await resolveExceptions(h.db(), manager(), { orgId: h.world().orgX, items: [{ id: created.id, version: 1 }], resolution: "written_off", note: "x".repeat(501) })).toEqual({ ok: false, code: "VALIDATION" });
    // Another tenant: a different org id is NOT_FOUND; a forged context sees nothing to update.
    expect(await resolveExceptions(h.db(), strangerY(), { orgId: h.world().orgX, items: [{ id: created.id, version: 1 }], resolution: "written_off" })).toEqual({ ok: false, code: "NOT_FOUND" });
    const forged = await resolveExceptions(h.db(), strangerY(), { orgId: h.world().orgY, items: [{ id: created.id, version: 1 }], resolution: "written_off" });
    expect(forged).toEqual({ ok: true, value: { updated: [], conflicts: [{ id: created.id, current: null }] } });
    expect(await current(created.id)).toMatchObject({ status: "open", version: 1 });
  });
});

describe("assign and snooze", () => {
  it("assigns to members only and snoozes within 90 days", async () => {
    const month = "2025-08-01";
    const created = await exception({ month, kind: "missing_payment", groupKey: "missing_payment", expected: 1_000n });
    expect(await assignExceptions(h.db(), manager(), { orgId: h.world().orgX, ids: [created.id], assigneeId: h.world().ownerY })).toEqual({ ok: false, code: "VALIDATION", fieldErrors: { assigneeId: ["not_a_member"] } });
    expect(await assignExceptions(h.db(), manager(), { orgId: h.world().orgX, ids: [created.id], assigneeId: h.world().advisorBX })).toEqual({ ok: true, value: [{ id: created.id, version: 2 }] });
    expect(await current(created.id)).toMatchObject({ assigneeId: h.world().advisorBX });

    const today = new Date("2026-12-09T10:00:00Z");
    expect(await snoozeExceptions(h.db(), manager(), { orgId: h.world().orgX, ids: [created.id], until: "2026-12-09" }, today)).toEqual({ ok: false, code: "VALIDATION", fieldErrors: { until: ["out_of_range"] } });
    expect(await snoozeExceptions(h.db(), manager(), { orgId: h.world().orgX, ids: [created.id], until: "2027-04-01" }, today)).toEqual({ ok: false, code: "VALIDATION", fieldErrors: { until: ["out_of_range"] } });
    // 00:30 in Prague on 16 December: "tomorrow" is the 17th, not the 16th (QA-15).
    expect(await snoozeExceptions(h.db(), manager(), { orgId: h.world().orgX, ids: [created.id], until: "2026-12-16" }, new Date("2026-12-15T23:30:00Z"))).toEqual({ ok: false, code: "VALIDATION", fieldErrors: { until: ["out_of_range"] } });
    expect(await snoozeExceptions(h.db(), manager(), { orgId: h.world().orgX, ids: [created.id], until: "2099-01-01" }, new Date("2098-12-31T00:00:00Z"))).toEqual({ ok: true, value: [{ id: created.id, version: 3 }] });
    const awake = await getInbox(h.db(), manager(), { period: "2025-08" });
    const snoozed = await getInbox(h.db(), manager(), { period: "2025-08", snoozed: "1" });
    expect(awake.ok && awake.value.openCount).toBe(0);
    expect(awake.ok && awake.value.snoozedCount).toBe(1);
    expect(snoozed.ok && snoozed.value.openCount).toBe(1);
  });
});

describe("matches", () => {
  it("confirms suggestions as fuzzy matches", async () => {
    const created = await exception({ month: "2025-09-01", kind: "suggested_match", groupKey: "suggested_match", policyId: policyB, advisorId: h.world().advisorIdB });
    expect(await confirmSuggestedMatches(h.db(), manager(), { orgId: h.world().orgX, ids: [created.id] })).toEqual({ ok: true, value: [{ id: created.id, version: 2 }] });
    expect(await current(created.id)).toMatchObject({ status: "resolved", resolution: "matched" });
    expect(await h.owner().statementLine.findUniqueOrThrow({ where: { id: created.lineId } })).toMatchObject({ matchStatus: "matched", matchMethod: "fuzzy_confirmed", policyId: policyB, advisorId: h.world().advisorIdB });
  });

  it("matches a line by hand to a policy of the same insurer and clears that policy's missing payment", async () => {
    const month = "2025-10-01";
    const unknown = await exception({ month, kind: "unknown_policy", groupKey: "unknown_policy:not_in_book", policyId: null });
    const missing = await exception({ month, kind: "missing_payment", groupKey: "missing_payment", policyId: policyB, advisorId: h.world().advisorIdB, expected: 5_000n });
    const other = await createInsurer(h.owner(), h.world().orgX, "INC");
    const foreign = await createPolicy(h.owner(), h.world().orgX, other, { number: "INC-1", clientName: "Jiný", advisorId: h.world().advisorIdA, start: "2024-01-01", premiumAnnualMinor: 100_000n });
    expect(await matchLineManually(h.db(), manager(), { orgId: h.world().orgX, exceptionId: unknown.id, policyId: foreign })).toEqual({ ok: false, code: "VALIDATION", fieldErrors: { policyId: ["other_insurer"] } });

    const found = await searchPolicies(h.db(), manager(), { orgId: h.world().orgX, insurerId: insurer.insurerId, q: "kučera" });
    expect(found.ok && found.value.map((option) => option.policyId)).toEqual([policyB]);
    expect(await matchLineManually(h.db(), manager(), { orgId: h.world().orgX, exceptionId: unknown.id, policyId: policyB })).toMatchObject({ ok: true, value: { id: unknown.id } });
    expect(await h.owner().statementLine.findUniqueOrThrow({ where: { id: unknown.lineId } })).toMatchObject({ matchStatus: "matched", matchMethod: "manual", policyId: policyB });
    expect(await current(missing.id)).toMatchObject({ status: "resolved", resolution: "matched" });
  });
});

describe("rules from a group", () => {
  it("creates the group's stored rule, bumps the version and queues one re-match (US-23)", async () => {
    const rules = [{ op: "strip_prefix" as const, arg: "LP-" }];
    const groupKey = ruleGroupKey(insurer.insurerId, rules);
    const month = "2025-11-01";
    await exception({ month, kind: "unknown_policy", groupKey, policyId: null, detail: { suggestedRules: rules } });
    await exception({ month, kind: "unknown_policy", groupKey, policyId: null, detail: { suggestedRules: rules } });

    expect(await createRuleFromGroup(h.db(), manager(), { orgId: h.world().orgX, groupKey, expectedCount: 3 })).toEqual({ ok: false, code: "CONFLICT" });
    const created = await createRuleFromGroup(h.db(), manager(), { orgId: h.world().orgX, groupKey, expectedCount: 2 });
    expect(created).toMatchObject({ ok: true, value: { rulesVersion: 2, lineCount: 2, message: { type: "rematch_insurer" } } });
    expect(await h.owner().normalizationRule.findMany({ where: { insurerId: insurer.insurerId }, select: { op: true, arg: true, createdFromGroupKey: true } })).toEqual([
      { op: "strip_prefix", arg: "LP-", createdFromGroupKey: groupKey },
    ]);
    expect(await h.owner().jobRun.count({ where: { idempotencyKey: `rematch:${insurer.insurerId}:2` } })).toBe(1);

    // A group without a stored suggestion, or a forged key, is refused.
    expect(await createRuleFromGroup(h.db(), manager(), { orgId: h.world().orgX, groupKey: "missing_payment", expectedCount: 1 })).toMatchObject({ ok: false, code: "VALIDATION" });
    expect(await createRuleFromGroup(h.db(), strangerY(), { orgId: h.world().orgY, groupKey, expectedCount: 2 })).toEqual({ ok: false, code: "NOT_FOUND" });
  });
});

describe("claim list CSV (T-OUT-02)", () => {
  it("exports the period's claims formula-safe, audits the export and refuses advisors and strangers", async () => {
    const month = "2025-12-01";
    const formula = await exception({ month, kind: "missing_payment", groupKey: "missing_payment", expected: 31_840n, clientName: "=cmd|' /C calc'!A0" });
    await h.owner().exception.update({ where: { id: formula.id }, data: { status: "resolved", resolution: "claim_raised", note: "+1 přijde", policyId: null } });

    const result = await exportClaims(h.db(), manager(), { orgId: h.world().orgX, insurerId: insurer.insurerId, period: "2025-12" });
    if (!result.ok) throw new Error(result.code);
    expect(result.value.rows).toBe(1);
    expect(result.value.fileName).toBe("reklamace-inb-2025-12.csv");
    const [header, line] = result.value.body.replace(/^﻿/, "").split("\r\n");
    expect(header).toContain('"Číslo smlouvy"');
    expect(line).toContain(`"'=cmd|' /C calc'!A0"`);
    expect(line).toContain(`"'+1 přijde"`);
    expect(line).toContain('"318,40"');
    expect(await h.owner().auditEvent.findFirst({ where: { action: "claims.export", subjectId: insurer.insurerId } })).toMatchObject({ detail: { period: "2025-12", rows: 1 } });

    expect(await exportClaims(h.db(), advisorA(), { orgId: h.world().orgX, insurerId: insurer.insurerId, period: "2025-12" })).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await exportClaims(h.db(), strangerY(), { orgId: h.world().orgY, insurerId: insurer.insurerId, period: "2025-12" })).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await exportClaims(h.db(), manager(), { orgId: h.world().orgX, insurerId: insurer.insurerId, period: "2025-13" })).toEqual({ ok: false, code: "VALIDATION" });
  });
});
