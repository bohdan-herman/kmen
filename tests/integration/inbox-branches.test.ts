import { randomUUID } from "node:crypto";

import { beforeAll, describe, expect, it } from "vitest";

import { getGroupPage, getInbox } from "@/features/matching/server/inbox";
import type { ExceptionKind } from "@/server/db/generated/client";

import { memberCtx } from "../support/contexts";
import { setupIsolationWorld } from "../support/isolation";
import { type BookInsurer, createImportWithLines, createInsurer } from "../support/matching-book";

/**
 * The inbox query's filters and summary (04-screens §6, US-21) beyond the
 * basics in inbox.test.ts: rule groups first with their suggested rule (a
 * malformed suggestion shows no rule), filters by insurer, kind and
 * assignee ("me", "none", a member), the money of clawback groups, the
 * resolved and claim counts of the inbox-zero summary, and the latest
 * period when none is asked for.
 */

const h = setupIsolationWorld();
const MONTH = "2024-05";

const manager = () => memberCtx(h.world().managerX, h.world().orgX, "manager");
const advisorA = () => memberCtx(h.world().advisorX, h.world().orgX, "advisor", { advisorId: h.world().advisorIdA });

let insurer: BookInsurer;
let other: BookInsurer;

interface Input {
  kind: ExceptionKind;
  groupKey: string;
  insurer?: BookInsurer;
  detail?: object;
  assigneeId?: string | null;
  delta?: bigint;
  status?: "open" | "resolved";
  resolution?: "claim_raised" | "written_off";
}

async function exception(input: Input): Promise<string> {
  const which = input.insurer ?? insurer;
  const { importId, lineIds } = await createImportWithLines(h.owner(), h.world().orgX, h.world().managerX, which, `${MONTH}-01`, [{ number: `IB-${randomUUID().slice(0, 8)}`, amountMinor: 5_000n, clientName: "Větvičková Iva" }], "received");
  const row = await h.owner().exception.create({
    data: {
      orgId: h.world().orgX,
      importId,
      insurerId: which.insurerId,
      period: new Date(`${MONTH}-01T00:00:00Z`),
      kind: input.kind,
      groupKey: input.groupKey,
      dedupeKey: `${input.kind}:${lineIds[0] ?? randomUUID()}`,
      lineId: lineIds[0] ?? null,
      advisorId: h.world().advisorIdA,
      assigneeId: input.assigneeId ?? null,
      amountDeltaMinor: input.delta ?? null,
      detail: input.detail ?? {},
      status: input.status ?? "open",
      resolution: input.resolution ?? null,
      resolvedAt: input.status === "resolved" ? new Date() : null,
    },
  });
  return row.id;
}

let ruleGroup: string;
let badRuleGroup: string;
let assigned: string;

beforeAll(async () => {
  insurer = await createInsurer(h.owner(), h.world().orgX, "IBR");
  other = await createInsurer(h.owner(), h.world().orgX, "IBO");
  ruleGroup = `unknown_policy:rule:${insurer.insurerId}:strip_prefix:LP-`;
  badRuleGroup = `unknown_policy:rule:${insurer.insurerId}:broken`;
  await exception({ kind: "unknown_policy", groupKey: ruleGroup, detail: { suggestedRules: [{ op: "strip_prefix", arg: "LP-" }] } });
  await exception({ kind: "unknown_policy", groupKey: ruleGroup, detail: { suggestedRules: [{ op: "strip_prefix", arg: "LP-" }] } });
  await exception({ kind: "unknown_policy", groupKey: badRuleGroup, detail: { suggestedRules: "strip everything" } });
  await exception({ kind: "unexpected_clawback", groupKey: "unexpected_clawback", insurer: other, delta: -12_000n });
  assigned = await exception({ kind: "amount_mismatch", groupKey: "amount_mismatch", assigneeId: h.world().managerX, delta: -300n });
  await exception({ kind: "amount_mismatch", groupKey: "amount_mismatch", status: "resolved", resolution: "claim_raised", delta: -100n });
  await exception({ kind: "amount_mismatch", groupKey: "amount_mismatch", insurer: other, status: "resolved", resolution: "written_off" });
}, 120_000);

describe("inbox groups", () => {
  it("lists rule groups first, with the suggested rule and insurer, and money for clawbacks", async () => {
    const inbox = await getInbox(h.db(), manager(), { period: MONTH });
    if (!inbox.ok) throw new Error(inbox.code);
    const keys = inbox.value.groups.map((group) => group.groupKey);
    expect(keys.slice(0, 2).toSorted()).toEqual([badRuleGroup, ruleGroup].toSorted());
    const rule = inbox.value.groups.find((group) => group.groupKey === ruleGroup);
    expect(rule).toMatchObject({ count: 2, rule: { insurerId: insurer.insurerId, rules: [{ op: "strip_prefix", arg: "LP-" }] }, insurerCode: "IBR", moneyMinor: null });
    expect(inbox.value.groups.find((group) => group.groupKey === badRuleGroup)).toMatchObject({ rule: null, insurerCode: null });
    expect(inbox.value.groups.find((group) => group.kind === "unexpected_clawback")?.moneyMinor).toBe(-12_000);
    expect(inbox.value.resolved).toEqual({ claim_raised: 1, written_off: 1 });
    expect(inbox.value.claims).toEqual([{ insurerId: insurer.insurerId, insurerCode: "IBR", count: 1 }]);
    expect(inbox.value.periods).toContain(MONTH);
  });

  it("filters by insurer, kind and assignee", async () => {
    const counts = async (query: Parameters<typeof getInbox>[2]) => {
      const inbox = await getInbox(h.db(), manager(), { period: MONTH, ...query });
      if (!inbox.ok) throw new Error(inbox.code);
      return inbox.value.openCount;
    };
    expect(await counts({ insurer: other.insurerId })).toBe(1);
    expect(await counts({ kind: "unknown_policy" })).toBe(3);
    expect(await counts({ assignee: "me" })).toBe(1);
    expect(await counts({ assignee: h.world().managerX })).toBe(1);
    expect(await counts({ assignee: "none" })).toBe(4);
    const mine = await getInbox(h.db(), manager(), { period: MONTH, assignee: "me" });
    expect(mine.ok && mine.value.groups.flatMap((group) => group.rows.map((row) => row.id))).toEqual([assigned]);
  });

  it("shows advisors no import facts and opens the latest period with open exceptions by default", async () => {
    const asAdvisor = await getInbox(h.db(), advisorA(), { period: MONTH });
    expect(asAdvisor).toMatchObject({ ok: true, value: { isManager: false, hasImports: true, totalLines: 0, resolved: {}, claims: [], matchingInsurers: [] } });

    const latest = await h.owner().exception.findFirstOrThrow({ where: { orgId: h.world().orgX, status: "open" }, orderBy: { period: "desc" }, select: { period: true } });
    const inbox = await getInbox(h.db(), manager(), {});
    expect(inbox.ok && inbox.value.period).toBe(latest.period.toISOString().slice(0, 7));
  });
});

describe("getGroupPage", () => {
  it("refuses malformed input and another organisation's id", async () => {
    const input = { orgId: h.world().orgX, period: MONTH, groupKey: ruleGroup, after: randomUUID() };
    expect(await getGroupPage(h.db(), manager(), { ...input, after: "x" })).toEqual({ ok: false, code: "VALIDATION" });
    expect(await getGroupPage(h.db(), manager(), { ...input, orgId: h.world().orgY })).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await getGroupPage(h.db(), manager(), { ...input, after: "00000000-0000-0000-0000-000000000000" })).toMatchObject({ ok: true, value: { nextAfter: null } });
  });
});
