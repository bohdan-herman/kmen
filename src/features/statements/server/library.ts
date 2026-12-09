import "server-only";

import type { MemberContext } from "@/server/auth/context";
import type { Db } from "@/server/db/client";
import type { ImportStatus } from "@/server/db/generated/client";
import { withUserTx } from "@/server/db/tx";
import { fail, ok, type Result } from "@/server/errors";
import { type IsoMonth, monthOf, monthsEndingWith, monthStart } from "@/shared/period";

/** Months in the library grid (04-screens §3: six on desktop, the last three on tablet). */
export const LIBRARY_MONTHS = 6;

export interface LibraryInsurerDto {
  id: string;
  shortCode: string;
  name: string;
  statementDay: number;
  /** Month the insurer was added; earlier cells are "not expected". */
  sinceMonth: IsoMonth;
}

export interface LibraryImportDto {
  importId: string;
  status: ImportStatus;
  rowCount: number;
  skippedRowCount: number;
  matchedCount: number;
}

export interface LibraryFileDto {
  fileId: string;
  insurerId: string;
  month: IsoMonth;
  name: string;
  sizeBytes: number;
  status: "uploading" | "stored";
  uploadedAt: string;
  uploadedBy: string | null;
  isSample: boolean;
  /** The newest import of the file that is not discarded. */
  latestImport: LibraryImportDto | null;
}

export interface LibraryDto {
  months: IsoMonth[];
  insurers: LibraryInsurerDto[];
  files: LibraryFileDto[];
}

/**
 * The statement library (US-10): every active insurer × the six months
 * ending with `lastMonth`, with the files that arrived and their imports.
 * Managers only — advisors get NOT_FOUND, shown as the neutral permission page.
 */
export async function listStatementLibrary(db: Db, member: MemberContext, lastMonth: IsoMonth): Promise<Result<LibraryDto>> {
  if (member.role === "advisor") {
    return fail("NOT_FOUND");
  }
  const months = monthsEndingWith(lastMonth, LIBRARY_MONTHS);
  const { insurers, files, uploaders } = await withUserTx(db, member, async (tx) => {
    const [insurers, files] = await Promise.all([
      tx.insurer.findMany({
        where: { orgId: member.orgId, active: true },
        select: { id: true, shortCode: true, name: true, statementDayOfMonth: true, createdAt: true },
        orderBy: [{ shortCode: "asc" }],
      }),
      tx.statementFile.findMany({
        where: {
          orgId: member.orgId,
          status: { in: ["uploading", "stored"] },
          period: { gte: monthStart(months[0] ?? lastMonth), lte: monthStart(lastMonth) },
        },
        select: {
          id: true,
          insurerId: true,
          period: true,
          originalName: true,
          sizeBytes: true,
          status: true,
          createdAt: true,
          uploadedById: true,
          isSample: true,
          imports: {
            where: { status: { not: "discarded" } },
            select: { id: true, status: true, receivedRowCount: true, skippedRowCount: true, matchedCount: true },
            orderBy: { createdAt: "desc" },
            take: 1,
          },
        },
        orderBy: [{ period: "asc" }, { createdAt: "asc" }],
      }),
    ]);
    const uploaderIds = [...new Set(files.flatMap((file) => (file.uploadedById === null ? [] : [file.uploadedById])))];
    const uploaders = uploaderIds.length === 0 ? [] : await tx.profile.findMany({ where: { id: { in: uploaderIds } }, select: { id: true, displayName: true } });
    return { insurers, files, uploaders };
  });
  const names = new Map(uploaders.map((profile) => [profile.id, profile.displayName]));

  return ok({
    months,
    insurers: insurers.map((insurer) => ({
      id: insurer.id,
      shortCode: insurer.shortCode,
      name: insurer.name,
      statementDay: insurer.statementDayOfMonth,
      sinceMonth: monthOf(insurer.createdAt),
    })),
    files: files.map((file) => {
      const latest = file.imports[0];
      return {
        fileId: file.id,
        insurerId: file.insurerId,
        month: monthOf(file.period),
        name: file.originalName,
        sizeBytes: file.sizeBytes,
        status: file.status === "stored" ? "stored" : "uploading",
        uploadedAt: file.createdAt.toISOString(),
        uploadedBy: file.uploadedById === null ? null : (names.get(file.uploadedById) ?? null),
        isSample: file.isSample,
        latestImport:
          latest === undefined
            ? null
            : {
                importId: latest.id,
                status: latest.status,
                rowCount: latest.receivedRowCount,
                skippedRowCount: latest.skippedRowCount,
                matchedCount: latest.matchedCount,
              },
      };
    }),
  });
}
