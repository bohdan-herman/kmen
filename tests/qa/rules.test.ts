import { describe, expect, it } from "vitest";

import { createRuleFromGroup } from "@/features/matching/server/decisions";
import { getInbox } from "@/features/matching/server/inbox";
import { listInsurerRules, moveRule, setRuleActive } from "@/features/matching/server/rules";
import { ruleGroupKey } from "@/features/matching/suggest-rules";
import type { Result } from "@/server/errors";
import type { NormalizationRule } from "@/shared/policy-key";

import { qaInsurer, setupQaWorld } from "./support";
import { daysFromToday, type ExceptionTarget, qaExceptions, qaImport } from "./support-matching";

/**
 * Normalisation rules (US-23, 04-screens §6 group actions and §11 "Pravidla"):
 * "make it a rule" from an inbox group against the count the inbox shows,
 * the settings list order, reorder and enable/disable, roles and tenants.
 */

const h = setupQaWorld();

function unwrap<T>(result: Result<T>): T {
  if (!result.ok) {
    throw new Error(`expected ok, got ${result.code}`);
  }
  return result.value;
}

const LP: NormalizationRule[] = [{ op: "strip_prefix", arg: "LP-" }];

async function target(month: string, insurerId?: string): Promise<ExceptionTarget> {
  const w = h.world();
  const insurer = insurerId ?? (await qaInsurer(h.owner(), w.orgX));
  const { importId } = await qaImport(h.owner(), w.orgX, w.managerX, insurer, month, [{ number: "FILLER-1", amountMinor: 1n }]);
  return { orgId: w.orgX, insurerId: insurer, importId, month };
}

/** `n` open exceptions of the insurer's "strip LP-" rule group. */
async function ruleGroup(t: ExceptionTarget, n: number, extra: { snoozedUntil?: string } = {}): Promise<string[]> {
  const groupKey = ruleGroupKey(t.insurerId, LP);
  return qaExceptions(
    h.owner(),
    t,
    Array.from({ length: n }, () => ({ kind: "unknown_policy" as const, groupKey, detail: { suggestedRules: LP }, ...extra })),
  );
}

/** The count of the rule group as the inbox shows it — what the UI sends as `expectedCount`. */
async function shownCount(month: string, groupKey: string): Promise<number | undefined> {
  const inbox = unwrap(await getInbox(h.db(), h.actors().manager, { period: month }));
  return inbox.groups.find((group) => group.groupKey === groupKey)?.count;
}

describe("make it a rule (US-23)", () => {
  it("creates the rule after the insurer's rules when the shown count matches; roles and tenants refused", async () => {
    const w = h.world();
    const t = await target("2033-01");
    await h.owner().normalizationRule.create({ data: { orgId: w.orgX, insurerId: t.insurerId, position: 1, op: "remove_chars", arg: "/", createdById: w.ownerX } });
    await ruleGroup(t, 3);
    const groupKey = ruleGroupKey(t.insurerId, LP);
    expect(await shownCount("2033-01", groupKey)).toBe(3);
    expect(await createRuleFromGroup(h.db(), h.actors().advisorA, { orgId: w.orgX, groupKey, expectedCount: 3 })).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await createRuleFromGroup(h.db(), h.actors().ownerY, { orgId: w.orgY, groupKey, expectedCount: 3 })).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await createRuleFromGroup(h.db(), h.actors().forged, { orgId: w.orgY, groupKey, expectedCount: 3 })).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await createRuleFromGroup(h.db(), h.actors().manager, { orgId: w.orgX, groupKey, expectedCount: 4 })).toEqual({ ok: false, code: "CONFLICT" });
    const created = unwrap(await createRuleFromGroup(h.db(), h.actors().manager, { orgId: w.orgX, groupKey, expectedCount: 3 }));
    expect(created.lineCount).toBe(3);
    const listed = unwrap(await listInsurerRules(h.db(), h.actors().manager)).find((item) => item.insurerId === t.insurerId);
    expect(listed?.rules.map((rule) => [rule.position, rule.op, rule.arg])).toEqual([
      [1, "remove_chars", "/"],
      [2, "strip_prefix", "LP-"],
    ]);
    expect(listed?.rulesVersion).toBe(created.rulesVersion);
  });

  it("QA-11: succeeds with the count the inbox shows when one row of the group is snoozed", async () => {
    const w = h.world();
    const t = await target("2033-02");
    await ruleGroup(t, 3);
    await ruleGroup(t, 1, { snoozedUntil: daysFromToday(5) });
    const groupKey = ruleGroupKey(t.insurerId, LP);
    const shown = await shownCount("2033-02", groupKey);
    expect(shown).toBe(3);
    expect(await createRuleFromGroup(h.db(), h.actors().manager, { orgId: w.orgX, groupKey, expectedCount: shown })).toMatchObject({ ok: true });
  });

  it("QA-11: succeeds with the count the inbox shows when the group still has open rows of an earlier month", async () => {
    const w = h.world();
    const earlier = await target("2033-03");
    const later = await target("2033-04", earlier.insurerId);
    await ruleGroup(earlier, 2);
    await ruleGroup(later, 5);
    const groupKey = ruleGroupKey(later.insurerId, LP);
    const shown = await shownCount("2033-04", groupKey);
    expect(shown).toBe(5);
    expect(await createRuleFromGroup(h.db(), h.actors().manager, { orgId: w.orgX, groupKey, expectedCount: shown })).toMatchObject({ ok: true });
  });

  it("QA-14: a repeated \"make it a rule\" (double submit, retry) does not add the same rule twice", async () => {
    const w = h.world();
    const t = await target("2033-05");
    await ruleGroup(t, 2);
    const groupKey = ruleGroupKey(t.insurerId, LP);
    unwrap(await createRuleFromGroup(h.db(), h.actors().manager, { orgId: w.orgX, groupKey, expectedCount: 2 }));
    // The re-match job has not run yet, so the group is still on screen with its button.
    await createRuleFromGroup(h.db(), h.actors().manager, { orgId: w.orgX, groupKey, expectedCount: 2 });
    expect(await h.owner().normalizationRule.count({ where: { insurerId: t.insurerId, op: "strip_prefix", arg: "LP-" } })).toBe(1);
  });
});

describe("rule settings: order, toggles, roles and tenants", () => {
  it("lists rules by position; reorder renumbers 1…n even from gapped positions; edges are conflicts", async () => {
    const w = h.world();
    const insurerId = await qaInsurer(h.owner(), w.orgX);
    const make = (position: number, arg: string) =>
      h.owner().normalizationRule.create({ data: { orgId: w.orgX, insurerId, position, op: "strip_prefix", arg, createdById: w.ownerX } }).then((row) => row.id);
    const r9 = await make(9, "C");
    const r1 = await make(1, "A");
    const r5 = await make(5, "B");
    const rules = async () => unwrap(await listInsurerRules(h.db(), h.actors().manager)).find((item) => item.insurerId === insurerId)?.rules ?? [];
    expect((await rules()).map((rule) => rule.ruleId)).toEqual([r1, r5, r9]);
    expect(await moveRule(h.db(), h.actors().manager, { orgId: w.orgX, ruleId: r1, direction: "up" })).toEqual({ ok: false, code: "CONFLICT" });
    expect(await moveRule(h.db(), h.actors().manager, { orgId: w.orgX, ruleId: r9, direction: "down" })).toEqual({ ok: false, code: "CONFLICT" });
    unwrap(await moveRule(h.db(), h.actors().manager, { orgId: w.orgX, ruleId: r9, direction: "up" }));
    expect((await rules()).map((rule) => [rule.ruleId, rule.position])).toEqual([
      [r1, 1],
      [r9, 2],
      [r5, 3],
    ]);
    // A disabled rule keeps its place in the list.
    unwrap(await setRuleActive(h.db(), h.actors().owner, { orgId: w.orgX, ruleId: r9, active: false }));
    expect((await rules()).map((rule) => [rule.ruleId, rule.active])).toEqual([
      [r1, true],
      [r9, false],
      [r5, true],
    ]);
  });

  it("another tenant cannot list, move or toggle org X's rules; advisors cannot toggle", async () => {
    const w = h.world();
    const insurerId = await qaInsurer(h.owner(), w.orgX);
    const rule = await h.owner().normalizationRule.create({ data: { orgId: w.orgX, insurerId, position: 1, op: "ltrim_zeros", arg: null, createdById: w.ownerX } });
    const yList = unwrap(await listInsurerRules(h.db(), h.actors().ownerY));
    expect(yList.map((item) => item.insurerId)).not.toContain(insurerId);
    expect(await setRuleActive(h.db(), h.actors().ownerY, { orgId: w.orgY, ruleId: rule.id, active: false })).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await moveRule(h.db(), h.actors().ownerY, { orgId: w.orgY, ruleId: rule.id, direction: "down" })).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await setRuleActive(h.db(), h.actors().forged, { orgId: w.orgY, ruleId: rule.id, active: false })).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await setRuleActive(h.db(), h.actors().advisorA, { orgId: w.orgX, ruleId: rule.id, active: false })).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await h.owner().normalizationRule.findUnique({ where: { id: rule.id }, select: { active: true } })).toEqual({ active: true });
  });
});
