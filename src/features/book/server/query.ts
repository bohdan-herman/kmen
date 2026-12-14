import "server-only";

import { z } from "zod";

import type { MemberContext } from "@/server/auth/context";
import type { Db } from "@/server/db/client";
import type { EndReason, Prisma, ProductLine } from "@/server/db/generated/client";
import { type Tx, withUserTx } from "@/server/db/tx";
import { fail, ok, type Result } from "@/server/errors";
import { similarClientIds } from "@/server/search/clients";
import { likeLiteral } from "@/server/search/text";
import { signCursor, verifyCursor } from "@/server/security/cursor";
import { addDays } from "@/features/legal/dates";
import { dateOf, dayOf, todayInPrague } from "@/shared/calendar-day";
import { minorToNumber } from "@/shared/minor-number";
import { canonicalKey } from "@/shared/policy-key";

import { BOOK_PAGE_SIZE, type BookFilter, type BookSort, bookFilterSchema } from "../schemas";

/**
 * The book table's reads (US-30): one keyset page and, separately, the total
 * count and premium of the filter (03 §9.2 — the count may fail on its own
 * and the rows still render). Sorting and filtering happen in Postgres; the
 * cursor is signed for exactly this organisation, filter and sort.
 */

export interface PolicyRowDto {
  id: string;
  version: number;
  policyNumber: string;
  clientId: string;
  clientName: string;
  insurerId: string;
  insurerCode: string;
  insurerName: string;
  productLine: ProductLine;
  advisorId: string;
  advisorName: string;
  premiumAnnualMinor: number;
  vehicleCount: number;
  status: "active" | "ended";
  endDate: string | null;
  endReason: EndReason | null;
  noticeDeadline: string | null;
  sendByDate: string | null;
}

export interface BookPageDto {
  rows: PolicyRowDto[];
  /** Null on the last page. */
  nextCursor: string | null;
}

export interface BookTotalsDto {
  count: number;
  premiumMinor: number;
}

export const ROW_SELECT = {
  id: true,
  version: true,
  policyNumber: true,
  productLine: true,
  status: true,
  premiumAnnualMinor: true,
  vehicleCount: true,
  noticeDeadline: true,
  sendByDate: true,
  endDate: true,
  endReason: true,
  clientId: true,
  insurerId: true,
  advisorId: true,
  updatedAt: true,
  policyKey: true,
  startDate: true,
  client: { select: { displayName: true } },
  insurer: { select: { shortCode: true, name: true } },
  advisor: { select: { displayName: true } },
} satisfies Prisma.PolicySelect;

type RowRecord = Prisma.PolicyGetPayload<{ select: typeof ROW_SELECT }>;

export function toRowDto(row: RowRecord): PolicyRowDto {
  return {
    id: row.id,
    version: row.version,
    policyNumber: row.policyNumber,
    clientId: row.clientId,
    clientName: row.client.displayName,
    insurerId: row.insurerId,
    insurerCode: row.insurer.shortCode,
    insurerName: row.insurer.name,
    productLine: row.productLine,
    advisorId: row.advisorId,
    advisorName: row.advisor.displayName,
    premiumAnnualMinor: minorToNumber(row.premiumAnnualMinor),
    vehicleCount: row.vehicleCount,
    status: row.status,
    endDate: row.endDate === null ? null : dayOf(row.endDate),
    endReason: row.endReason,
    noticeDeadline: row.noticeDeadline === null ? null : dayOf(row.noticeDeadline),
    sendByDate: row.sendByDate === null ? null : dayOf(row.sendByDate),
  };
}

async function filterWhere(tx: Tx, member: MemberContext, filter: BookFilter, today: string): Promise<Prisma.PolicyWhereInput> {
  const orgId = member.orgId;
  // An advisor's book is their own policies. RLS also lets them read a
  // colleague's policy whose deadline was assigned to them (ADR 0021); that one
  // is reached from Termíny, not listed in the book.
  const and: Prisma.PolicyWhereInput[] = [member.role === "advisor" ? { orgId, advisorId: member.advisorId ?? "" } : { orgId }];
  if (filter.status !== null) {
    and.push({ status: filter.status });
  }
  if (filter.insurer.length > 0) {
    and.push({ insurerId: { in: filter.insurer } });
  }
  if (filter.advisor.length > 0) {
    and.push({ advisorId: { in: filter.advisor } });
  }
  if (filter.product.length > 0) {
    and.push({ productLine: { in: filter.product } });
  }
  if (filter.window !== null) {
    // Renewal windows: active policies whose notice deadline is within N days (partial index).
    and.push({ status: "active", noticeDeadline: { gte: dateOf(today), lte: dateOf(addDays(today, filter.window)) } });
  }
  if (filter.q.length >= 2) {
    const key = canonicalKey(filter.q);
    const clientIds = await similarClientIds(tx, orgId, filter.q);
    and.push({
      OR: [
        { policyNumber: { contains: likeLiteral(filter.q), mode: "insensitive" } },
        ...(key === "" ? [] : [{ policyKey: { startsWith: key } }]),
        ...(clientIds.length === 0 ? [] : [{ clientId: { in: clientIds } }]),
      ],
    });
  }
  return { AND: and };
}

/** The sort column and how its keyset value is written into a cursor and read back. */
const SORTS: Record<BookSort, { column: "updatedAt" | "policyKey" | "premiumAnnualMinor" | "noticeDeadline" | "startDate"; nullable: boolean }> = {
  updated: { column: "updatedAt", nullable: false },
  number: { column: "policyKey", nullable: false },
  premium: { column: "premiumAnnualMinor", nullable: false },
  notice: { column: "noticeDeadline", nullable: true },
  start: { column: "startDate", nullable: false },
};

const cursorPayload = z.object({ v: z.string().max(100).nullable(), id: z.uuid() });
type CursorPayload = z.infer<typeof cursorPayload>;

function keysetValue(row: RowRecord, sort: BookSort): string | null {
  switch (sort) {
    case "updated":
      return row.updatedAt.toISOString();
    case "number":
      return row.policyKey;
    case "premium":
      return row.premiumAnnualMinor.toString();
    case "notice":
      return row.noticeDeadline === null ? null : dayOf(row.noticeDeadline);
    case "start":
      return dayOf(row.startDate);
  }
}

function typedValue(sort: BookSort, value: string): Date | string | bigint {
  switch (sort) {
    case "updated":
      return new Date(value);
    case "number":
      return value;
    case "premium":
      return BigInt(value);
    case "notice":
    case "start":
      return dateOf(value);
  }
}

/** Rows after the cursor in the order `(column dir [nulls last], id dir)`. */
function afterCursor(sort: BookSort, dir: "asc" | "desc", cursor: CursorPayload): Prisma.PolicyWhereInput {
  const { column, nullable } = SORTS[sort];
  const op = dir === "asc" ? "gt" : "lt";
  if (cursor.v === null) {
    // Only nullable columns produce null cursors; nulls sort last.
    return { [column]: null, id: { [op]: cursor.id } };
  }
  const value = typedValue(sort, cursor.v);
  return {
    OR: [
      { [column]: { [op]: value } },
      { [column]: value, id: { [op]: cursor.id } },
      ...(nullable ? [{ [column]: null }] : []),
    ],
  };
}

function orderBy(sort: BookSort, dir: "asc" | "desc"): Prisma.PolicyOrderByWithRelationInput[] {
  const { column, nullable } = SORTS[sort];
  return [nullable ? { [column]: { sort: dir, nulls: "last" } } : { [column]: dir }, { id: dir }];
}

function cursorScope(orgId: string, filter: BookFilter): string {
  return `book:${orgId}:${JSON.stringify(filter)}`;
}

export interface CursorDeps {
  /** BETTER_AUTH_SECRET: the cursor HMAC key is derived from it (src/server/security/cursor.ts). */
  cursorSecret: string;
  today?: string;
}

/**
 * One page of the book: the first one without a cursor, later ones after a
 * signed cursor. A cursor signed for another filter, sort or organisation is
 * rejected (VALIDATION), so it cannot be replayed into a different query.
 */
export async function listPolicies(db: Db, member: MemberContext, rawFilter: unknown, cursor: string | null, deps: CursorDeps): Promise<Result<BookPageDto>> {
  const parsed = bookFilterSchema.safeParse(rawFilter);
  if (!parsed.success) {
    return fail("VALIDATION");
  }
  const filter = parsed.data;
  let after: CursorPayload | null = null;
  if (cursor !== null) {
    const payload = cursorPayload.safeParse(await verifyCursor(deps.cursorSecret, cursorScope(member.orgId, filter), cursor));
    if (!payload.success) {
      return fail("VALIDATION");
    }
    after = payload.data;
  }
  const today = deps.today ?? todayInPrague();
  const rows = await withUserTx(db, member, async (tx) => {
    const where = await filterWhere(tx, member, filter, today);
    return tx.policy.findMany({
      where: after === null ? where : { AND: [where, afterCursor(filter.sort, filter.dir, after)] },
      select: ROW_SELECT,
      orderBy: orderBy(filter.sort, filter.dir),
      take: BOOK_PAGE_SIZE + 1,
    });
  });
  const page = rows.slice(0, BOOK_PAGE_SIZE);
  const last = page.at(-1);
  const nextCursor =
    rows.length > BOOK_PAGE_SIZE && last !== undefined
      ? await signCursor(deps.cursorSecret, cursorScope(member.orgId, filter), { v: keysetValue(last, filter.sort), id: last.id } satisfies CursorPayload)
      : null;
  return ok({ rows: page.map(toRowDto), nextCursor });
}

/** Count and premium total of the filter (the table footer, 04-screens §7). */
export async function bookTotals(db: Db, member: MemberContext, rawFilter: unknown, today = todayInPrague()): Promise<Result<BookTotalsDto>> {
  const parsed = bookFilterSchema.safeParse(rawFilter);
  if (!parsed.success) {
    return fail("VALIDATION");
  }
  const totals = await withUserTx(db, member, async (tx) =>
    tx.policy.aggregate({
      where: await filterWhere(tx, member, parsed.data, today),
      _count: { _all: true },
      _sum: { premiumAnnualMinor: true },
    }),
  );
  return ok({ count: totals._count._all, premiumMinor: minorToNumber(totals._sum.premiumAnnualMinor ?? 0n) });
}
