import "server-only";

import type { InsurerHint, TemplateCandidate } from "@/features/imports/parser";
import { mappingSpecSchema } from "@/features/imports/schemas";
import type { MemberContext } from "@/server/auth/context";
import type { Db } from "@/server/db/client";
import { withUserTx } from "@/server/db/tx";
import { fail, ok, type Result } from "@/server/errors";
import { type IsoMonth, monthStart } from "@/shared/period";

export interface ImportContextDto {
  month: IsoMonth;
  /** A closed month takes no imports (ADR 0010); the page says so instead of failing late. */
  monthClosed: boolean;
  insurers: InsurerHint[];
  templates: TemplateCandidate[];
  /** Stored originals of the month that were never imported (04-screens §4 step 1, "from the library"). */
  waiting: { fileId: string; name: string }[];
}

/**
 * What the import page hands the parser worker: the organisation's active
 * insurers (file-name hints, the insurer picker) and every saved template.
 * A stored spec that no longer passes the schema is left out, never guessed at.
 */
export async function getImportContext(db: Db, member: MemberContext, month: IsoMonth): Promise<Result<ImportContextDto>> {
  if (member.role === "advisor") {
    return fail("NOT_FOUND");
  }
  const [insurers, templates, period, waiting] = await withUserTx(db, member, (tx) =>
    Promise.all([
      tx.insurer.findMany({ where: { orgId: member.orgId, active: true }, select: { id: true, name: true, shortCode: true }, orderBy: { shortCode: "asc" } }),
      tx.mappingTemplate.findMany({
        where: { orgId: member.orgId, insurer: { active: true } },
        select: { id: true, insurerId: true, name: true, version: true, spec: true },
        orderBy: [{ insurerId: "asc" }, { name: "asc" }, { version: "desc" }],
      }),
      tx.period.findFirst({ where: { orgId: member.orgId, month: monthStart(month) }, select: { status: true } }),
      tx.statementFile.findMany({
        where: { orgId: member.orgId, period: monthStart(month), status: "stored", imports: { none: { status: { not: "discarded" } } } },
        select: { id: true, originalName: true },
        orderBy: { createdAt: "asc" },
      }),
    ]),
  );
  return ok({
    month,
    monthClosed: period?.status === "closed",
    insurers,
    waiting: waiting.map((file) => ({ fileId: file.id, name: file.originalName })),
    templates: templates.flatMap((template) => {
      const spec = mappingSpecSchema.safeParse(template.spec);
      return spec.success ? [{ templateId: template.id, insurerId: template.insurerId, name: template.name, version: template.version, spec: spec.data }] : [];
    }),
  });
}
