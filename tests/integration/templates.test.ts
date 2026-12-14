import { describe, expect, it } from "vitest";

import { deleteMappingTemplate, listMappingTemplates } from "@/features/imports/server/templates";
import { withUserTx } from "@/server/db/tx";

import { memberCtx } from "../support/contexts";
import { setupIsolationWorld } from "../support/isolation";
import { createImportWithLines, createInsurer } from "../support/matching-book";

/** Settings › Šablony (04-screens §11, QA-51): list per insurer with last use; delete only unused versions. */
const h = setupIsolationWorld();

function manager(orgId = h.world().orgX) {
  return memberCtx(h.world().managerX, orgId, "manager");
}

async function template(insurerId: string, name: string, version: number) {
  const { orgX, ownerX } = h.world();
  return h.owner().mappingTemplate.create({ data: { orgId: orgX, insurerId, name, version, spec: {}, createdById: ownerX }, select: { id: true } });
}

async function usedBy(templateId: string, insurer: Awaited<ReturnType<typeof createInsurer>>) {
  const { orgX, ownerX } = h.world();
  const created = await createImportWithLines(h.owner(), orgX, ownerX, insurer, "2026-10-01", [{ number: "SAB-1", amountMinor: 100_00n }]);
  await h.owner().statementImport.update({ where: { id: created.importId }, data: { mappingTemplateId: templateId } });
}

describe("mapping templates in settings", () => {
  it("lists every version per insurer, newest first, with its imports and last use", async () => {
    const insurer = await createInsurer(h.owner(), h.world().orgX, "SAB");
    const v1 = await template(insurer.insurerId, "Měsíční", 1);
    const v2 = await template(insurer.insurerId, "Měsíční", 2);
    await usedBy(v1.id, insurer);
    await usedBy(v1.id, insurer);
    const listed = await listMappingTemplates(h.db(), manager());
    if (!listed.ok) {
      throw new Error(listed.code);
    }
    const entry = listed.value.find((item) => item.insurerId === insurer.insurerId);
    expect(entry?.templates.map((row) => [row.templateId, row.version, row.importCount, row.lastUsedAt === null])).toEqual([
      [v2.id, 2, 0, true],
      [v1.id, 1, 2, false],
    ]);
  });

  it("deletes an unused version once, audited; refuses a used one with CONFLICT", async () => {
    const insurer = await createInsurer(h.owner(), h.world().orgX, "SAC");
    const unused = await template(insurer.insurerId, "Kvartál", 1);
    const used = await template(insurer.insurerId, "Kvartál", 2);
    await usedBy(used.id, insurer);
    const { orgX, managerX } = h.world();

    expect(await deleteMappingTemplate(h.db(), manager(), { orgId: orgX, templateId: unused.id })).toEqual({ ok: true, value: null });
    expect(await h.owner().mappingTemplate.count({ where: { id: unused.id } })).toBe(0);
    expect(await h.owner().auditEvent.findFirst({ where: { action: "template.delete", subjectId: unused.id } })).toMatchObject({ actorId: managerX });
    expect(await deleteMappingTemplate(h.db(), manager(), { orgId: orgX, templateId: unused.id })).toEqual({ ok: false, code: "NOT_FOUND" });

    expect(await deleteMappingTemplate(h.db(), manager(), { orgId: orgX, templateId: used.id })).toEqual({ ok: false, code: "CONFLICT" });
    expect(await h.owner().mappingTemplate.count({ where: { id: used.id } })).toBe(1);
  });

  it("is for managers of the template's organisation only", async () => {
    const { orgX, orgY, advisorX, ownerY } = h.world();
    const insurer = await createInsurer(h.owner(), orgX, "SAD");
    const row = await template(insurer.insurerId, "Roční", 1);
    expect(await listMappingTemplates(h.db(), memberCtx(advisorX, orgX, "advisor"))).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await deleteMappingTemplate(h.db(), memberCtx(advisorX, orgX, "advisor"), { orgId: orgX, templateId: row.id })).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await deleteMappingTemplate(h.db(), memberCtx(ownerY, orgY, "owner"), { orgId: orgY, templateId: row.id })).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await deleteMappingTemplate(h.db(), manager(), { orgId: orgY, templateId: row.id })).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await deleteMappingTemplate(h.db(), manager(), { orgId: orgX, templateId: "nope" })).toEqual({ ok: false, code: "VALIDATION" });
    expect(await h.owner().mappingTemplate.count({ where: { id: row.id } })).toBe(1);
  });

  it("refuses deleting a used version in SQL too, so imports never lose their mapping", async () => {
    const insurer = await createInsurer(h.owner(), h.world().orgX, "SAE");
    const used = await template(insurer.insurerId, "Starý", 1);
    await usedBy(used.id, insurer);
    const deleted = await withUserTx(h.db(), manager(), (tx) => tx.mappingTemplate.deleteMany({ where: { id: used.id } }));
    expect(deleted.count).toBe(0);
    expect(await h.owner().mappingTemplate.count({ where: { id: used.id } })).toBe(1);
  });
});
