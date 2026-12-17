import "server-only";

import { z } from "zod";

import type { MemberContext } from "@/server/auth/context";
import type { Db } from "@/server/db/client";
import type { ExceptionKind, ImportStatus, LineKind, MatchMethod, MatchStatus } from "@/server/db/generated/client";
import { withUserTx } from "@/server/db/tx";
import { fail, ok, type Result } from "@/server/errors";
import { jobProgressSchema, type JobProgress } from "@/server/jobs/messages";

import { type MatchReason, matchReasonSchema } from "../schemas";

/**
 * The import summary and its lines (04-screens §5, US-20): the import's
 * facts, how its lines were matched, and one line's explanation. Managers
 * only for now — an advisor's view of the lines of their own book comes with
 * the period views. Lines page by line number (keyset), 100 at a time.
 */

export const LINES_PAGE = 100;

export const importViewQuery = z.object({
  after: z.coerce.number().pipe(z.int().min(0).max(1_000_000)).optional(),
  line: z.uuid().optional(),
});

export interface ImportFactsDto {
  importId: string;
  status: ImportStatus;
  insurerId: string;
  insurerName: string;
  insurerCode: string;
  month: string;
  fileId: string;
  fileName: string;
  fileStored: boolean;
  templateName: string | null;
  templateVersion: number | null;
  rulesVersion: number;
  uploadedBy: string | null;
  createdAt: string;
  totalLines: number;
  skippedLines: number;
  amountTotalMinor: number;
  byStatus: Record<MatchStatus, number>;
  openExceptionsByKind: Partial<Record<ExceptionKind, number>>;
  openExceptions: number;
  job: { status: string; progress: JobProgress | null } | null;
}

export interface ImportLineDto {
  lineId: string;
  lineNo: number;
  policyNumberRaw: string;
  clientNameRaw: string | null;
  kind: LineKind;
  lineDate: string | null;
  premiumBaseMinor: number | null;
  amountMinor: number;
  expectedAmountMinor: number | null;
  matchStatus: MatchStatus;
  matchMethod: MatchMethod | null;
  /** The open exception of the line, if any. */
  exceptionKind: ExceptionKind | null;
}

export interface LineDetailDto extends ImportLineDto {
  reason: MatchReason | null;
  raw: Record<string, string>;
  policyNumber: string | null;
  exceptionDetail: Record<string, unknown> | null;
}

export interface ImportViewDto {
  facts: ImportFactsDto;
  lines: ImportLineDto[];
  /** `after` for the next page, or null on the last one. */
  nextAfter: number | null;
  selected: LineDetailDto | null;
}

const rawSchema = z.record(z.string(), z.string());

function toNumber(value: bigint | null): number | null {
  return value === null ? null : Number(value);
}

function isoDay(value: Date | null): string | null {
  return value === null ? null : value.toISOString().slice(0, 10);
}

export async function getImportView(db: Db, member: MemberContext, importId: string, query: z.infer<typeof importViewQuery>): Promise<Result<ImportViewDto>> {
  if (member.role === "advisor") {
    return fail("NOT_FOUND");
  }
  return withUserTx(db, member, async (tx): Promise<Result<ImportViewDto>> => {
    const row = await tx.statementImport.findFirst({
      where: { id: importId, orgId: member.orgId, status: { not: "discarded" } },
      select: {
        status: true,
        period: true,
        rulesVersion: true,
        receivedRowCount: true,
        skippedRowCount: true,
        amountTotalMinor: true,
        createdAt: true,
        createdById: true,
        insurerId: true,
        insurer: { select: { name: true, shortCode: true } },
        file: { select: { id: true, originalName: true, status: true } },
        mappingTemplate: { select: { name: true, version: true } },
      },
    });
    if (row === null) {
      return fail("NOT_FOUND");
    }
    const statuses = await tx.statementLine.groupBy({ by: ["matchStatus"], where: { importId }, _count: { _all: true } });
    const kinds = await tx.exception.groupBy({ by: ["kind"], where: { importId, status: "open" }, _count: { _all: true } });
    const uploader = await tx.profile.findFirst({ where: { id: row.createdById }, select: { displayName: true } });
    const job = await tx.jobRun.findFirst({
      where: { orgId: member.orgId, subjectId: importId, type: "match_import" },
      orderBy: { createdAt: "desc" },
      select: { status: true, progress: true },
    });
    const pageRows = await tx.statementLine.findMany({
      where: { importId, ...(query.after === undefined ? {} : { lineNo: { gt: query.after } }) },
      orderBy: { lineNo: "asc" },
      take: LINES_PAGE + 1,
      select: {
        id: true,
        lineNo: true,
        policyNumberRaw: true,
        clientNameRaw: true,
        kind: true,
        lineDate: true,
        premiumBaseMinor: true,
        amountMinor: true,
        expectedAmountMinor: true,
        matchStatus: true,
        matchMethod: true,
      },
    });
    const page = pageRows.slice(0, LINES_PAGE);
    const exceptions = await tx.exception.findMany({
      where: { importId, status: "open", lineId: { in: page.map((line) => line.id) } },
      select: { lineId: true, kind: true },
    });
    const exceptionOf = new Map(exceptions.map((exception) => [exception.lineId, exception.kind]));
    const lines = page.map(
      (line): ImportLineDto => ({
        lineId: line.id,
        lineNo: line.lineNo,
        policyNumberRaw: line.policyNumberRaw,
        clientNameRaw: line.clientNameRaw,
        kind: line.kind,
        lineDate: isoDay(line.lineDate),
        premiumBaseMinor: toNumber(line.premiumBaseMinor),
        amountMinor: Number(line.amountMinor),
        expectedAmountMinor: toNumber(line.expectedAmountMinor),
        matchStatus: line.matchStatus,
        matchMethod: line.matchMethod,
        exceptionKind: exceptionOf.get(line.id) ?? null,
      }),
    );

    let selected: LineDetailDto | null = null;
    if (query.line !== undefined) {
      const line = await tx.statementLine.findFirst({
        where: { id: query.line, importId },
        select: {
          id: true,
          lineNo: true,
          policyNumberRaw: true,
          clientNameRaw: true,
          kind: true,
          lineDate: true,
          premiumBaseMinor: true,
          amountMinor: true,
          expectedAmountMinor: true,
          matchStatus: true,
          matchMethod: true,
          matchReason: true,
          raw: true,
          policy: { select: { policyNumber: true } },
        },
      });
      if (line !== null) {
        const exception = await tx.exception.findFirst({ where: { lineId: line.id, status: "open" }, select: { kind: true, detail: true } });
        const reason = matchReasonSchema.safeParse(line.matchReason);
        const raw = rawSchema.safeParse(line.raw);
        const detail = z.record(z.string(), z.unknown()).safeParse(exception?.detail);
        selected = {
          lineId: line.id,
          lineNo: line.lineNo,
          policyNumberRaw: line.policyNumberRaw,
          clientNameRaw: line.clientNameRaw,
          kind: line.kind,
          lineDate: isoDay(line.lineDate),
          premiumBaseMinor: toNumber(line.premiumBaseMinor),
          amountMinor: Number(line.amountMinor),
          expectedAmountMinor: toNumber(line.expectedAmountMinor),
          matchStatus: line.matchStatus,
          matchMethod: line.matchMethod,
          exceptionKind: exception?.kind ?? null,
          reason: reason.success ? reason.data : null,
          raw: raw.success ? raw.data : {},
          policyNumber: line.policy?.policyNumber ?? null,
          exceptionDetail: detail.success ? detail.data : null,
        };
      }
    }

    const byStatus: Record<MatchStatus, number> = { matched: 0, suggested: 0, unmatched: 0, ignored: 0 };
    for (const status of statuses) {
      byStatus[status.matchStatus] = status._count._all;
    }
    const progress = job === null ? null : jobProgressSchema.safeParse(job.progress);
    return ok({
      facts: {
        importId,
        status: row.status,
        insurerId: row.insurerId,
        insurerName: row.insurer.name,
        insurerCode: row.insurer.shortCode,
        month: row.period.toISOString().slice(0, 7),
        fileId: row.file.id,
        fileName: row.file.originalName,
        fileStored: row.file.status === "stored",
        templateName: row.mappingTemplate?.name ?? null,
        templateVersion: row.mappingTemplate?.version ?? null,
        rulesVersion: row.rulesVersion,
        uploadedBy: uploader?.displayName ?? null,
        createdAt: row.createdAt.toISOString(),
        totalLines: row.receivedRowCount,
        skippedLines: row.skippedRowCount,
        amountTotalMinor: Number(row.amountTotalMinor),
        byStatus,
        openExceptionsByKind: Object.fromEntries(kinds.map((kind) => [kind.kind, kind._count._all])),
        openExceptions: kinds.reduce((total, kind) => total + kind._count._all, 0),
        job: job === null ? null : { status: job.status, progress: progress?.success === true ? progress.data : null },
      },
      lines,
      nextAfter: pageRows.length > LINES_PAGE ? (page.at(-1)?.lineNo ?? null) : null,
      selected,
    });
  });
}
