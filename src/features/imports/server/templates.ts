import "server-only";

import { saveMappingTemplateInput } from "@/features/imports/schemas";
import { recordAudit } from "@/server/audit";
import type { MemberContext } from "@/server/auth/context";
import type { Db } from "@/server/db/client";
import { withUserTx } from "@/server/db/tx";
import { expectedDbError, fail, ok, type Result } from "@/server/errors";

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
