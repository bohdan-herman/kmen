import { randomUUID } from "node:crypto";

import { describe, expect, it } from "vitest";

import { getImportContext } from "@/features/imports/server/context";
import { createImport } from "@/features/imports/server/ingest";
import { deleteMappingTemplate, listMappingTemplates, saveMappingTemplate } from "@/features/imports/server/templates";
import type { Result } from "@/server/errors";

import { qaInsurer, setupQaWorld } from "./support";
import { dropOrg, qaOrg } from "./support-orgs";

/**
 * Settings › Šablony (04-screens §11, the fix of QA-51): mapping templates
 * listed per insurer with version and last use; only a version no import
 * refers to can be deleted (CONFLICT otherwise, and RLS repeats the rule);
 * managers only, per tenant.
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

/** A stored statement file of `insurerId` in `orgId`, as the owner. */
async function storedFile(orgId: string, insurerId: string, userId: string): Promise<string> {
  const id = randomUUID();
  await h.owner().statementFile.create({
    data: {
      id,
      orgId,
      insurerId,
      period: new Date("2026-11-01T00:00:00Z"),
      status: "stored",
      originalName: "vypis.csv",
      fileKind: "csv",
      contentType: "text/csv",
      sizeBytes: 100,
      sha256: randomUUID().replaceAll("-", "").padEnd(64, "0"),
      r2Key: `org/${orgId}/statements/${id}/vypis.csv`,
      uploadedById: userId,
    },
  });
  return id;
}

function importWith(orgId: string, fileId: string, mappingTemplateId: string) {
  return { orgId, fileId, mappingTemplateId, encoding: null, declaredRowCount: 2, declaredChunkCount: 1, declaredAmountMinor: 0, skippedRowCount: 0, idempotencyKey: randomUUID() };
}

describe("mapping templates: list (Settings › Šablony)", () => {
  it("per insurer, active first then by code; per name newest version first; with import count and last use; insurers without templates left out", async () => {
    const org = await qaOrg(h.owner());
    try {
      const ctx = org.owner.ctx;
      const owner = h.owner();
      const make = async (shortCode: string, active = true) =>
        (await owner.insurer.create({ data: { orgId: org.orgId, name: `Pojišťovna ${shortCode}`, shortCode, statementDayOfMonth: 10, active } })).id;
      const zul = await make("ZUL");
      const abc = await make("ABC");
      const old = await make("AAA");
      await make("NIC");
      const save = (insurerId: string, name: string) => saveMappingTemplate(h.db(), ctx, { insurerId, name, spec: SPEC });
      const z1 = unwrap(await save(zul, "Měsíční"));
      const z2 = unwrap(await save(zul, "Měsíční"));
      const zb = unwrap(await save(zul, "Bonusy"));
      const a1 = unwrap(await save(abc, "Výpis"));
      const o1 = unwrap(await save(old, "Starý"));
      await owner.insurer.update({ where: { id: old }, data: { active: false } });
      // z2 used twice (the later import is the last use), a1 once; z1 and zb never.
      const first = unwrap(await createImport(h.db(), ctx, importWith(org.orgId, await storedFile(org.orgId, zul, org.owner.userId), z2.templateId)));
      await owner.statementImport.update({ where: { id: first.importId }, data: { createdAt: new Date("2026-11-03T08:00:00Z") } });
      const second = unwrap(await createImport(h.db(), ctx, importWith(org.orgId, await storedFile(org.orgId, zul, org.owner.userId), z2.templateId)));
      await owner.statementImport.update({ where: { id: second.importId }, data: { createdAt: new Date("2026-12-04T09:30:00Z") } });
      unwrap(await createImport(h.db(), ctx, importWith(org.orgId, await storedFile(org.orgId, abc, org.owner.userId), a1.templateId)));

      const list = unwrap(await listMappingTemplates(h.db(), ctx));
      expect(list.map((insurer) => [insurer.shortCode, insurer.active])).toEqual([
        ["ABC", true],
        ["ZUL", true],
        ["AAA", false],
      ]);
      const zulTemplates = list.find((insurer) => insurer.insurerId === zul)?.templates ?? [];
      expect(zulTemplates.map((t) => [t.templateId, t.name, t.version, t.importCount, t.lastUsedAt])).toEqual([
        [zb.templateId, "Bonusy", 1, 0, null],
        [z2.templateId, "Měsíční", 2, 2, "2026-12-04T09:30:00.000Z"],
        [z1.templateId, "Měsíční", 1, 0, null],
      ]);
      expect(list.find((insurer) => insurer.insurerId === abc)?.templates).toMatchObject([{ templateId: a1.templateId, importCount: 1 }]);
      expect(list.find((insurer) => insurer.insurerId === old)?.templates).toMatchObject([{ templateId: o1.templateId, importCount: 0 }]);
    } finally {
      await dropOrg(h.owner(), org);
    }
  });

  it("managers only, and never another tenant's templates", async () => {
    const a = h.actors();
    const insurer = await qaInsurer(h.owner(), h.world().orgX);
    const saved = unwrap(await saveMappingTemplate(h.db(), a.manager, { insurerId: insurer, name: "Tajná", spec: SPEC }));
    expect(await listMappingTemplates(h.db(), a.advisorA)).toEqual({ ok: false, code: "NOT_FOUND" });
    const ownerList = unwrap(await listMappingTemplates(h.db(), a.owner));
    expect(ownerList.flatMap((row) => row.templates.map((t) => t.templateId))).toContain(saved.templateId);
    for (const stranger of [a.ownerY, a.forged]) {
      const list = await listMappingTemplates(h.db(), stranger);
      const ids = list.ok ? list.value.flatMap((row) => row.templates.map((t) => t.templateId)) : [];
      expect(ids).not.toContain(saved.templateId);
    }
  });
});

describe("mapping templates: delete only unused", () => {
  it("deletes an unused version once; the list and the mapper stop offering it; the other versions stay", async () => {
    const m = h.actors().manager;
    const { orgX } = h.world();
    const insurer = await qaInsurer(h.owner(), orgX);
    const v1 = unwrap(await saveMappingTemplate(h.db(), m, { insurerId: insurer, name: "Mazací", spec: SPEC }));
    const v2 = unwrap(await saveMappingTemplate(h.db(), m, { insurerId: insurer, name: "Mazací", spec: SPEC }));
    expect(await deleteMappingTemplate(h.db(), m, { orgId: orgX, templateId: v1.templateId })).toEqual({ ok: true, value: null });
    expect(await deleteMappingTemplate(h.db(), m, { orgId: orgX, templateId: v1.templateId })).toEqual({ ok: false, code: "NOT_FOUND" });
    const listed = unwrap(await listMappingTemplates(h.db(), m)).find((row) => row.insurerId === insurer)?.templates ?? [];
    expect(listed.map((t) => t.templateId)).toEqual([v2.templateId]);
    const context = unwrap(await getImportContext(h.db(), m, "2026-11"));
    expect(context.templates.filter((t) => t.insurerId === insurer).map((t) => t.version)).toEqual([2]);
    expect(await h.owner().auditEvent.count({ where: { orgId: orgX, action: "template.delete", subjectId: v1.templateId } })).toBe(1);
    // A later save continues after the highest version that exists.
    expect(unwrap(await saveMappingTemplate(h.db(), m, { insurerId: insurer, name: "Mazací", spec: SPEC })).version).toBe(3);
  });

  it("refuses a version an import used (CONFLICT), also after that import was discarded; the import keeps its mapping", async () => {
    const m = h.actors().manager;
    const { orgX, managerX } = h.world();
    const insurer = await qaInsurer(h.owner(), orgX);
    const used = unwrap(await saveMappingTemplate(h.db(), m, { insurerId: insurer, name: "Použitá", spec: SPEC }));
    const created = unwrap(await createImport(h.db(), m, importWith(orgX, await storedFile(orgX, insurer, managerX), used.templateId)));
    expect(await deleteMappingTemplate(h.db(), m, { orgId: orgX, templateId: used.templateId })).toEqual({ ok: false, code: "CONFLICT" });
    await h.owner().statementImport.update({ where: { id: created.importId }, data: { status: "discarded" } });
    expect(await deleteMappingTemplate(h.db(), m, { orgId: orgX, templateId: used.templateId })).toEqual({ ok: false, code: "CONFLICT" });
    expect(await h.owner().statementImport.findUniqueOrThrow({ where: { id: created.importId }, select: { mappingTemplateId: true } })).toEqual({ mappingTemplateId: used.templateId });
    // RLS repeats the rule without the application in front of it.
    const direct = await h.attempt(managerX, orgX, (tx) => tx.mappingTemplate.deleteMany({ where: { id: used.templateId } }));
    expect(direct).toEqual({ ok: true, value: { count: 0 } });
    expect(await h.owner().mappingTemplate.count({ where: { id: used.templateId } })).toBe(1);
  });

  it("refuses advisors, another tenant, a forged context and a mismatched organisation id", async () => {
    const a = h.actors();
    const { orgX, orgY, advisorX, ownerY } = h.world();
    const insurer = await qaInsurer(h.owner(), orgX);
    const saved = unwrap(await saveMappingTemplate(h.db(), a.manager, { insurerId: insurer, name: "Chráněná", spec: SPEC }));
    expect(await deleteMappingTemplate(h.db(), a.advisorA, { orgId: orgX, templateId: saved.templateId })).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await deleteMappingTemplate(h.db(), a.ownerY, { orgId: orgY, templateId: saved.templateId })).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await deleteMappingTemplate(h.db(), a.ownerY, { orgId: orgX, templateId: saved.templateId })).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await deleteMappingTemplate(h.db(), a.forged, { orgId: orgY, templateId: saved.templateId })).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await deleteMappingTemplate(h.db(), a.manager, { orgId: orgX, templateId: "not-a-uuid" })).toEqual({ ok: false, code: "VALIDATION" });
    // In SQL: an advisor and another tenant delete nothing.
    expect(await h.attempt(advisorX, orgX, (tx) => tx.mappingTemplate.deleteMany({ where: { id: saved.templateId } }))).toEqual({ ok: true, value: { count: 0 } });
    expect(await h.attempt(ownerY, orgY, (tx) => tx.mappingTemplate.deleteMany({ where: { id: saved.templateId } }))).toEqual({ ok: true, value: { count: 0 } });
    expect(await h.owner().mappingTemplate.count({ where: { id: saved.templateId } })).toBe(1);
  });
});
