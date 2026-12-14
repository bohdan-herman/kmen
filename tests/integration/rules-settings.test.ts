import { describe, expect, it } from "vitest";

import { listInsurerRules, moveRule, setRuleActive } from "@/features/matching/server/rules";

import { memberCtx } from "../support/contexts";
import { setupIsolationWorld } from "../support/isolation";
import { createImportWithLines, createInsurer } from "../support/matching-book";

/** Rule settings (US-23): every change bumps the version, is audited and queues one re-match job. */
const h = setupIsolationWorld();

function manager() {
  return memberCtx(h.world().managerX, h.world().orgX, "manager");
}

async function rulesOf(insurerId: string) {
  return h.owner().normalizationRule.findMany({ where: { insurerId }, orderBy: { position: "asc" }, select: { id: true, op: true, arg: true, position: true, active: true } });
}

describe("rule settings", () => {
  it("lists rules per insurer, reorders them and re-matches the insurer", async () => {
    const insurer = await createInsurer(h.owner(), h.world().orgX, "RUL", [
      { op: "strip_prefix", arg: "LP-" },
      { op: "remove_chars", arg: "/" },
      { op: "ltrim_zeros", arg: null },
    ]);
    const listed = await listInsurerRules(h.db(), manager());
    if (!listed.ok) throw new Error(listed.code);
    expect(listed.value.find((item) => item.insurerId === insurer.insurerId)?.rules.map((rule) => rule.op)).toEqual(["strip_prefix", "remove_chars", "ltrim_zeros"]);

    const [first, second] = await rulesOf(insurer.insurerId);
    const moved = await moveRule(h.db(), manager(), { orgId: h.world().orgX, ruleId: second?.id, direction: "up" });
    expect(moved).toMatchObject({ ok: true, value: { rulesVersion: 2, message: { type: "rematch_insurer", orgId: h.world().orgX, actorUserId: h.world().managerX } } });
    expect((await rulesOf(insurer.insurerId)).map((rule) => [rule.id, rule.position])).toEqual([
      [second?.id, 1],
      [first?.id, 2],
      [expect.any(String), 3],
    ]);
    expect(await h.owner().jobRun.findFirst({ where: { idempotencyKey: `rematch:${insurer.insurerId}:2` } })).toMatchObject({ type: "rematch_insurer", status: "queued", subjectId: insurer.insurerId, payload: { insurerId: insurer.insurerId, rulesVersion: 2 } });
    expect(await h.owner().auditEvent.findFirst({ where: { action: "rules.reorder", subjectId: second?.id ?? "" } })).toMatchObject({ actorId: h.world().managerX });

    expect(await moveRule(h.db(), manager(), { orgId: h.world().orgX, ruleId: second?.id, direction: "up" })).toEqual({ ok: false, code: "CONFLICT" });
  });

  it("offers the insurer's own latest printed number as the test field's example (M9 review m23)", async () => {
    const insurer = await createInsurer(h.owner(), h.world().orgX, "RUE");
    const silent = await createInsurer(h.owner(), h.world().orgX, "RUS");
    const { importId } = await createImportWithLines(h.owner(), h.world().orgX, h.world().managerX, insurer, "2026-09-01", [
      { number: "RE 0012345 01", amountMinor: 100n },
      { number: "RE 0099999 01", amountMinor: 100n },
    ]);
    await h.owner().statementImport.update({ where: { id: importId }, data: { status: "ready" } });
    const listed = await listInsurerRules(h.db(), manager());
    if (!listed.ok) throw new Error(listed.code);
    expect(listed.value.find((item) => item.insurerId === insurer.insurerId)?.numberExample).toBe("RE 0012345 01");
    expect(listed.value.find((item) => item.insurerId === silent.insurerId)?.numberExample).toBeNull();
  });

  it("switches a rule off and on, each time with a new version", async () => {
    const insurer = await createInsurer(h.owner(), h.world().orgX, "RUM", [{ op: "strip_prefix", arg: "X" }]);
    const [rule] = await rulesOf(insurer.insurerId);
    expect(await setRuleActive(h.db(), manager(), { orgId: h.world().orgX, ruleId: rule?.id, active: false })).toMatchObject({ ok: true, value: { rulesVersion: 2 } });
    expect(await setRuleActive(h.db(), manager(), { orgId: h.world().orgX, ruleId: rule?.id, active: false })).toEqual({ ok: false, code: "CONFLICT" });
    expect(await setRuleActive(h.db(), manager(), { orgId: h.world().orgX, ruleId: rule?.id, active: true })).toMatchObject({ ok: true, value: { rulesVersion: 3 } });
    expect(await h.owner().jobRun.count({ where: { subjectId: insurer.insurerId, type: "rematch_insurer" } })).toBe(2);
  });

  it("refuses advisors, other tenants and malformed input without changing anything", async () => {
    const insurer = await createInsurer(h.owner(), h.world().orgX, "RUN", [{ op: "strip_prefix", arg: "A" }, { op: "strip_suffix", arg: "B" }]);
    const [rule] = await rulesOf(insurer.insurerId);
    const advisor = memberCtx(h.world().advisorX, h.world().orgX, "advisor");
    expect(await listInsurerRules(h.db(), advisor)).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await moveRule(h.db(), advisor, { orgId: h.world().orgX, ruleId: rule?.id, direction: "down" })).toEqual({ ok: false, code: "NOT_FOUND" });
    const stranger = memberCtx(h.world().ownerY, h.world().orgY, "owner");
    expect(await moveRule(h.db(), stranger, { orgId: h.world().orgY, ruleId: rule?.id, direction: "down" })).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await setRuleActive(h.db(), stranger, { orgId: h.world().orgX, ruleId: rule?.id, active: false })).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await setRuleActive(h.db(), manager(), { orgId: h.world().orgX, ruleId: "not-a-uuid", active: false })).toEqual({ ok: false, code: "VALIDATION" });
    // A forged context (org X's manager claiming org Y): RLS shows no rule.
    const forged = memberCtx(h.world().managerX, h.world().orgY, "manager");
    expect(await moveRule(h.db(), forged, { orgId: h.world().orgY, ruleId: rule?.id, direction: "down" })).toEqual({ ok: false, code: "NOT_FOUND" });
    expect((await rulesOf(insurer.insurerId)).map((item) => item.position)).toEqual([1, 2]);
    expect((await h.owner().insurer.findUniqueOrThrow({ where: { id: insurer.insurerId } })).rulesVersion).toBe(1);
  });
});
