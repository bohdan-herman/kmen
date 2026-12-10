import { randomUUID } from "node:crypto";

import type { ExceptionKind, PrismaClient } from "@/server/db/generated/client";

import { type LineInput, createImportWithLines } from "../support/matching-book";

/**
 * Exceptions for the inbox QA checks, created as the database owner so each
 * test states exactly which rows exist. Every test uses its own insurer and
 * month (`YYYY-MM`) so its rows stay apart from the rest of the suite.
 */

export interface QaImport {
  importId: string;
  lineIds: string[];
}

/** A received import of `insurerId` for `month` with the given lines. */
export async function qaImport(owner: PrismaClient, orgId: string, userId: string, insurerId: string, month: string, lines: LineInput[]): Promise<QaImport> {
  return createImportWithLines(owner, orgId, userId, { insurerId, rules: [] }, `${month}-01`, lines, "received");
}

export interface ExceptionSpec {
  kind?: ExceptionKind;
  groupKey?: string;
  lineId?: string | null;
  policyId?: string | null;
  advisorId?: string | null;
  assigneeId?: string | null;
  expectedMinor?: bigint | null;
  actualMinor?: bigint | null;
  deltaMinor?: bigint | null;
  snoozedUntil?: string | null;
  status?: "open" | "resolved";
  resolution?: "matched" | "accepted_difference" | "claim_raised" | "written_off" | "not_an_issue" | null;
  detail?: object;
  note?: string | null;
}

export interface ExceptionTarget {
  orgId: string;
  insurerId: string;
  importId: string;
  month: string;
}

/** Exceptions in one statement (ids are uuidv7 from the database, so insertion order is id order). */
export async function qaExceptions(owner: PrismaClient, target: ExceptionTarget, specs: readonly ExceptionSpec[]): Promise<string[]> {
  const rows = specs.map((spec) => {
    const kind = spec.kind ?? "missing_payment";
    return {
      orgId: target.orgId,
      importId: target.importId,
      insurerId: target.insurerId,
      period: new Date(`${target.month}-01T00:00:00Z`),
      kind,
      groupKey: spec.groupKey ?? kind,
      dedupeKey: `${kind}:qa:${randomUUID()}`,
      lineId: spec.lineId ?? null,
      policyId: spec.policyId ?? null,
      advisorId: spec.advisorId ?? null,
      assigneeId: spec.assigneeId ?? null,
      expectedAmountMinor: spec.expectedMinor ?? null,
      actualAmountMinor: spec.actualMinor ?? null,
      amountDeltaMinor: spec.deltaMinor ?? null,
      snoozedUntil: spec.snoozedUntil === undefined || spec.snoozedUntil === null ? null : new Date(`${spec.snoozedUntil}T00:00:00Z`),
      status: spec.status ?? ("open" as const),
      resolution: spec.resolution ?? null,
      note: spec.note ?? null,
      detail: spec.detail ?? {},
    };
  });
  const created = await owner.exception.createManyAndReturn({ data: rows, select: { id: true, dedupeKey: true } });
  const byKey = new Map(created.map((row) => [row.dedupeKey, row.id]));
  return rows.map((row) => byKey.get(row.dedupeKey) ?? "");
}

/** A day `n` days from the real today (snooze and "awake" compare with the real clock). */
export function daysFromToday(n: number): string {
  const day = new Date();
  day.setUTCDate(day.getUTCDate() + n);
  return day.toISOString().slice(0, 10);
}
