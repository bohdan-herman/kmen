import "server-only";

import { deleteMappingTemplateInput, saveMappingTemplateInput } from "@/features/imports/schemas";
import { recordAudit } from "@/server/audit";
import type { MemberContext } from "@/server/auth/context";
import type { Db } from "@/server/db/client";
import { withUserTx } from "@/server/db/tx";
import { expectedDbError, fail, guarded, ok, type Result } from "@/server/errors";

export interface SavedTemplateDto {
  templateId: string;
  name: string;
  version: number;
}

/**
 * Saves the mapper's spec as the next version of the insurer's named template
 * (US-12). The spec is validated again here; it is data, never code. Imports
 * keep pointing at the version they were read with.
 */
export async function saveMappingTemplate(db: Db, member: MemberContext, raw: unknown): Promise<Result<SavedTemplateDto>> {
  const parsed = saveMappingTemplateInput.safeParse(raw);
  if (!parsed.success) {
    return fail("VALIDATION");
  }
  if (member.role === "advisor") {
    return fail("NOT_FOUND");
  }
  const { insurerId, name, spec } = parsed.data;
  try {
    return await withUserTx(db, member, async (tx): Promise<Result<SavedTemplateDto>> => {
      const insurer = await tx.insurer.findFirst({ where: { id: insurerId, orgId: member.orgId, active: true }, select: { id: true } });
      if (insurer === null) {
        return fail("NOT_FOUND");
      }
      const latest = await tx.mappingTemplate.findFirst({
        where: { orgId: member.orgId, insurerId, name },
        select: { version: true },
        orderBy: { version: "desc" },
      });
      const created = await tx.mappingTemplate.create({
        data: { orgId: member.orgId, insurerId, name, version: (latest?.version ?? 0) + 1, spec, createdById: member.userId },
        select: { id: true, version: true },
      });
      await recordAudit(tx, member, { action: "template.save", subjectType: "mapping_template", subjectId: created.id, detail: { version: created.version } });
      return ok({ templateId: created.id, name, version: created.version });
    });
  } catch (error) {
    const code = expectedDbError(error);
    if (code === undefined) {
      throw error;
    }
    return fail(code);
  }
}

export interface TemplateVersionDto {
  templateId: string;
  name: string;
  version: number;
  createdAt: string;
  /** When an import last used this version; null if none did. */
  lastUsedAt: string | null;
  importCount: number;
}

export interface InsurerTemplatesDto {
  insurerId: string;
  shortCode: string;
  name: string;
  active: boolean;
  templates: TemplateVersionDto[];
}

function isManager(member: MemberContext): boolean {
  return member.role === "owner" || member.role === "manager";
}

/**
 * Settings › Šablony (04-screens §11): each insurer's mapping templates,
 * every version with its last use, newest version first within a name.
 * Managers only; insurers without templates are left out.
 */
export async function listMappingTemplates(db: Db, member: MemberContext): Promise<Result<InsurerTemplatesDto[]>> {
  if (!isManager(member)) {
    return fail("NOT_FOUND");
  }
  return withUserTx(db, member, async (tx) => {
    const [insurers, uses] = await Promise.all([
      tx.insurer.findMany({
        where: { orgId: member.orgId, mappingTemplates: { some: {} } },
        select: {
          id: true,
          shortCode: true,
          name: true,
          active: true,
          mappingTemplates: { select: { id: true, name: true, version: true, createdAt: true }, orderBy: [{ name: "asc" }, { version: "desc" }] },
        },
        orderBy: [{ active: "desc" }, { shortCode: "asc" }],
      }),
      tx.statementImport.groupBy({
        by: ["mappingTemplateId"],
        where: { orgId: member.orgId, mappingTemplateId: { not: null } },
        _count: { _all: true },
        _max: { createdAt: true },
      }),
    ]);
    const used = new Map(uses.map((row) => [row.mappingTemplateId, row]));
    return ok(
      insurers.map((insurer) => ({
        insurerId: insurer.id,
        shortCode: insurer.shortCode,
        name: insurer.name,
        active: insurer.active,
        templates: insurer.mappingTemplates.map((template) => {
          const use = used.get(template.id);
          return {
            templateId: template.id,
            name: template.name,
            version: template.version,
            createdAt: template.createdAt.toISOString(),
            lastUsedAt: use?._max.createdAt?.toISOString() ?? null,
            importCount: use?._count._all ?? 0,
          };
        }),
      })),
    );
  });
}

/**
 * Deletes a template version no import used (04-screens §11 "delete only
 * unused"). A used version answers CONFLICT: imports keep pointing at the
 * mapping they were read with. RLS repeats the rule.
 */
export async function deleteMappingTemplate(db: Db, member: MemberContext, raw: unknown): Promise<Result<null>> {
  const parsed = deleteMappingTemplateInput.safeParse(raw);
  if (!parsed.success) {
    return fail("VALIDATION");
  }
  if (!isManager(member) || parsed.data.orgId !== member.orgId) {
    return fail("NOT_FOUND");
  }
  const { templateId } = parsed.data;
  return guarded(() =>
    withUserTx(db, member, async (tx): Promise<Result<null>> => {
      const template = await tx.mappingTemplate.findFirst({
        where: { id: templateId, orgId: member.orgId },
        select: { id: true, version: true, _count: { select: { imports: true } } },
      });
      if (template === null) {
        return fail("NOT_FOUND");
      }
      if (template._count.imports > 0) {
        return fail("CONFLICT");
      }
      const { count } = await tx.mappingTemplate.deleteMany({ where: { id: templateId, orgId: member.orgId, imports: { none: {} } } });
      if (count !== 1) {
        return fail("CONFLICT");
      }
      await recordAudit(tx, member, { action: "template.delete", subjectType: "mapping_template", subjectId: templateId, detail: { version: template.version } });
      return ok(null);
    }),
  );
}
