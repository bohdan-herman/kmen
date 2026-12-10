import { randomUUID } from "node:crypto";

import { describe, expect, it } from "vitest";

import { getBookOptions } from "@/features/book/server/detail";
import { getImportContext } from "@/features/imports/server/context";
import * as templates from "@/features/imports/server/templates";
import { createInsurer, listInsurers, updateInsurer } from "@/features/insurers/server/insurers";
import type { Result } from "@/server/errors";

import { dropOrg, qaOrg } from "./support-orgs";
import { qaInsurer, qaPolicies, setupQaWorld } from "./support";

/**
 * Insurers and mapping templates (US-12, architecture §6.2/§9.2, 04-screens
 * §11 Pojišťovny/Šablony): list order and counts, field validation,
 * duplicate codes, versioning, roles and tenants.
 */

const h = setupQaWorld();

const SPEC = {
  version: 1,
  sheets: { mode: "first" },
  headerRow: 1,
  headerRows: 1,
  columns: { policyNumber: "Smlouva", amount: "Provize" },
  decimal: ",",
  dates: "d.m.yyyy",
  kind: { source: "sign" },
  skipPrefixes: [],
} as const;

function unwrap<T>(result: Result<T>): T {
  if (!result.ok) {
    throw new Error(`expected ok, got ${result.code}`);
  }
  return result.value;
}

const fields = (patch: Record<string, unknown> = {}) => ({ name: "Lipová pojišťovna", shortCode: "LIP", statementDayOfMonth: 5, active: true, ...patch });

describe("insurers", () => {
  it("lists active insurers first, each group by code, with the count of every policy (active and ended)", async () => {
    const org = await qaOrg(h.owner());
    try {
      const ctx = org.owner.ctx;
      const zul = unwrap(await createInsurer(h.db(), ctx, fields({ name: "Žulová", shortCode: "zul" })));
      const abc = unwrap(await createInsurer(h.db(), ctx, fields({ name: "Ábelova", shortCode: "ABC", active: false })));
      const mly = unwrap(await createInsurer(h.db(), ctx, fields({ name: "Mlýnská", shortCode: "MLY" })));
      await qaPolicies(h.owner(), org.orgId, mly.id, [{ advisorId: org.houseId }, { advisorId: org.houseId, status: "ended" }, { advisorId: org.houseId }]);
      const list = unwrap(await listInsurers(h.db(), ctx));
      expect(list.map((i) => [i.shortCode, i.active, i.policyCount])).toEqual([
        ["MLY", true, 3],
        ["ZUL", true, 0],
        ["ABC", false, 0],
      ]);
      expect(list.map((i) => i.id)).toEqual([mly.id, zul.id, abc.id]);
    } finally {
      await dropOrg(h.owner(), org);
    }
  });

  it("validates name, code and statement day at their limits", async () => {
    const org = await qaOrg(h.owner());
    try {
      const ctx = org.owner.ctx;
      for (const bad of [{ shortCode: "AB" }, { shortCode: "ABCD" }, { shortCode: "AB1" }, { shortCode: "ŽLU" }, { statementDayOfMonth: 0 }, { statementDayOfMonth: 29 }, { name: " a " }, { name: "x".repeat(121) }]) {
        expect(await createInsurer(h.db(), ctx, fields(bad))).toMatchObject({ ok: false, code: "VALIDATION" });
      }
      for (const good of [{ statementDayOfMonth: 1, shortCode: "AAA" }, { statementDayOfMonth: 28, shortCode: "BBB" }, { name: "x".repeat(120), shortCode: "CCC" }]) {
        expect(await createInsurer(h.db(), ctx, fields(good))).toMatchObject({ ok: true });
      }
      expect(await h.owner().insurer.count({ where: { orgId: org.orgId } })).toBe(3);
    } finally {
      await dropOrg(h.owner(), org);
    }
  });

  it("refuses a duplicate code in any case on create and on update; the same code in another organisation is fine", async () => {
    const org = await qaOrg(h.owner());
    const other = await qaOrg(h.owner());
    try {
      const lip = unwrap(await createInsurer(h.db(), org.owner.ctx, fields()));
      const vlt = unwrap(await createInsurer(h.db(), org.owner.ctx, fields({ name: "Vltavín", shortCode: "VLT" })));
      expect(await createInsurer(h.db(), org.owner.ctx, fields({ shortCode: " lip " }))).toEqual({ ok: false, code: "CONFLICT", fieldErrors: { shortCode: ["code_taken"] } });
      expect(await updateInsurer(h.db(), org.owner.ctx, { ...fields({ shortCode: "lip" }), id: vlt.id })).toEqual({ ok: false, code: "CONFLICT", fieldErrors: { shortCode: ["code_taken"] } });
      expect(await createInsurer(h.db(), other.owner.ctx, fields())).toMatchObject({ ok: true });
      // Keeping one's own code on update is not a conflict.
      expect(await updateInsurer(h.db(), org.owner.ctx, { ...fields({ name: "Lipová a.s." }), id: lip.id })).toEqual({ ok: true, value: null });
    } finally {
      await dropOrg(h.owner(), org);
      await dropOrg(h.owner(), other);
    }
  });

  it("managers write; advisors cannot list or write but read insurers where they work (book filters)", async () => {
    const a = h.actors();
    const insurer = await qaInsurer(h.owner(), h.world().orgX, "Čtecí pojišťovna");
    expect(await createInsurer(h.db(), a.manager, fields({ shortCode: "MGR" }))).toMatchObject({ ok: true });
    expect(await listInsurers(h.db(), a.advisorA)).toEqual({ ok: false, code: "FORBIDDEN" });
    expect(await updateInsurer(h.db(), a.advisorA, { ...fields({ shortCode: "ADV" }), id: insurer })).toEqual({ ok: false, code: "FORBIDDEN" });
    const options = await getBookOptions(h.db(), a.advisorA);
    expect(options.insurers.map((i) => i.id)).toContain(insurer);
    // Tenants: org Y neither sees nor edits X's insurer.
    expect(unwrap(await listInsurers(h.db(), a.ownerY)).map((i) => i.id)).not.toContain(insurer);
    expect(await updateInsurer(h.db(), a.ownerY, { ...fields({ shortCode: "YYY" }), id: insurer })).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await updateInsurer(h.db(), a.forged, { ...fields({ shortCode: "YYY" }), id: insurer })).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await h.owner().insurer.findUnique({ where: { id: insurer }, select: { name: true } })).toEqual({ name: "Čtecí pojišťovna" });
  });
});

describe("mapping templates", () => {
  it("numbers versions per insurer and name; the import context offers the newest version first", async () => {
    const m = h.actors().manager;
    const [ins1, ins2] = [await qaInsurer(h.owner(), h.world().orgX), await qaInsurer(h.owner(), h.world().orgX)];
    const name = `Šablona ${randomUUID().slice(0, 6)}`;
    const save = (insurerId: string, templateName = name) => templates.saveMappingTemplate(h.db(), m, { insurerId, name: templateName, spec: SPEC });
    expect(unwrap(await save(ins1)).version).toBe(1);
    expect(unwrap(await save(ins1)).version).toBe(2);
    expect(unwrap(await save(ins2)).version).toBe(1);
    expect(unwrap(await save(ins1, `${name} B`)).version).toBe(1);
    const context = unwrap(await getImportContext(h.db(), m, "2026-11"));
    const mine = context.templates.filter((t) => t.insurerId === ins1 && t.name === name);
    expect(mine.map((t) => t.version)).toEqual([2, 1]);
  });

  it("two saves of the same template at once never produce the same version twice", async () => {
    const m = h.actors().manager;
    const insurer = await qaInsurer(h.owner(), h.world().orgX);
    const name = `Souběh ${randomUUID().slice(0, 6)}`;
    const outcomes = await Promise.all([1, 2, 3].map(() => templates.saveMappingTemplate(h.db(), m, { insurerId: insurer, name, spec: SPEC })));
    for (const outcome of outcomes) {
      expect(outcome.ok || outcome.code === "CONFLICT").toBe(true);
    }
    const versions = await h.owner().mappingTemplate.findMany({ where: { insurerId: insurer, name }, select: { version: true } });
    expect(new Set(versions.map((v) => v.version)).size).toBe(versions.length);
  });

  it("refuses advisors, inactive insurers and another tenant's insurer", async () => {
    const a = h.actors();
    const inactive = await qaInsurer(h.owner(), h.world().orgX);
    await h.owner().insurer.update({ where: { id: inactive }, data: { active: false } });
    const input = (insurerId: string) => ({ insurerId, name: "Cizí", spec: SPEC });
    expect(await templates.saveMappingTemplate(h.db(), a.advisorA, input(h.seed().insurers.x))).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await templates.saveMappingTemplate(h.db(), a.manager, input(inactive))).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await templates.saveMappingTemplate(h.db(), a.manager, input(h.seed().insurers.y))).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await templates.saveMappingTemplate(h.db(), a.forged, input(h.seed().insurers.y))).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await getImportContext(h.db(), a.advisorA, "2026-11")).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await h.owner().mappingTemplate.count({ where: { insurerId: { in: [inactive, h.seed().insurers.y] }, name: "Cizí" } })).toBe(0);
  });

  it("QA-51: templates can be listed per insurer and an unused one deleted (Settings › Šablony)", () => {
    // 04-screens §11: "mapping templates per insurer with version and last use — delete only unused".
    // The data layer offers only `saveMappingTemplate`; there is no read or delete for the settings section.
    const exported = Object.keys(templates);
    expect(exported).toEqual(expect.arrayContaining(["listMappingTemplates", "deleteMappingTemplate"]));
  });
});
