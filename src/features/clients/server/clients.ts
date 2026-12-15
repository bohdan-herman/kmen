import "server-only";

import { z } from "zod";

import { recordAudit } from "@/server/audit";
import type { MemberContext } from "@/server/auth/context";
import type { Db } from "@/server/db/client";
import { type Tx, withUserTx } from "@/server/db/tx";
import { expectedDbError, fail, ok, type Result } from "@/server/errors";
import { clientBookOf, nearestClientNames, similarClientIds } from "@/server/search/clients";
import { signCursor, verifyCursor } from "@/server/security/cursor";
import { dayOf } from "@/shared/calendar-day";
import { fieldErrorsOf } from "@/shared/field-errors";
import { minorToNumber } from "@/shared/minor-number";

import { clientInputSchema, clientSearchSchema, updateClientInputSchema } from "../schemas";

/**
 * Clients (US-32, 04-screens §8): a keyset list by name, typo-tolerant search,
 * the detail with the client's policies, create and edit. Advisors see and
 * write their own clients only (RLS); the IČO checksum is validated by the
 * shared schema before anything is written.
 */

export interface ClientRowDto {
  id: string;
  version: number;
  name: string;
  kind: "person" | "company";
  ico: string | null;
  advisorId: string;
  advisorName: string;
  policyCount: number;
  activePolicyCount: number;
  premiumMinor: number;
  nextNoticeDeadline: string | null;
}

export interface ClientListDto {
  rows: ClientRowDto[];
  nextCursor: string | null;
  /** When a search found nothing: the closest names (04-screens §8). */
  nearest: string[];
}

export const CLIENT_PAGE_SIZE = 100;
const SEARCH_LIMIT = 100;

const cursorPayload = z.object({ name: z.string().max(200), id: z.uuid() });

async function withPolicyStats(tx: Tx, orgId: string, clients: { id: string; version: number; displayName: string; kind: "person" | "company"; ico: string | null; advisorId: string; advisor: { displayName: string } }[]): Promise<ClientRowDto[]> {
  if (clients.length === 0) {
    return [];
  }
  const ids = clients.map((client) => client.id);
  const [all, active] = await Promise.all([
    tx.policy.groupBy({ by: ["clientId"], where: { orgId, clientId: { in: ids } }, _count: { _all: true } }),
    tx.policy.groupBy({
      by: ["clientId"],
      where: { orgId, clientId: { in: ids }, status: "active" },
      _count: { _all: true },
      _sum: { premiumAnnualMinor: true },
      _min: { noticeDeadline: true },
    }),
  ]);
  const totals = new Map(all.map((row) => [row.clientId, row._count._all]));
  const actives = new Map(active.map((row) => [row.clientId, row]));
  return clients.map((client) => {
    const stats = actives.get(client.id);
    return {
      id: client.id,
      version: client.version,
      name: client.displayName,
      kind: client.kind,
      ico: client.ico,
      advisorId: client.advisorId,
      advisorName: client.advisor.displayName,
      policyCount: totals.get(client.id) ?? 0,
      activePolicyCount: stats?._count._all ?? 0,
      premiumMinor: minorToNumber(stats?._sum.premiumAnnualMinor ?? 0n),
      nextNoticeDeadline: stats?._min.noticeDeadline == null ? null : dayOf(stats._min.noticeDeadline),
    };
  });
}

const CLIENT_SELECT = { id: true, version: true, displayName: true, kind: true, ico: true, advisorId: true, advisor: { select: { displayName: true } } } as const;

/**
 * Without a search: every visible client by name, in keyset pages. With a
 * search (≥ 2 characters): the 100 most similar names, no further pages.
 */
export async function listClients(db: Db, member: MemberContext, rawQuery: unknown, cursor: string | null, cursorSecret: string): Promise<Result<ClientListDto>> {
  const q = clientSearchSchema.parse(rawQuery);
  const scope = `clients:${member.orgId}`;
  let after: z.infer<typeof cursorPayload> | null = null;
  if (cursor !== null) {
    const payload = cursorPayload.safeParse(await verifyCursor(cursorSecret, scope, cursor));
    if (!payload.success || q.length >= 2) {
      return fail("VALIDATION");
    }
    after = payload.data;
  }
  // The list is the member's book; RLS alone would add the clients of colleagues' policies they hold (ADR 0021).
  const book = clientBookOf(member);
  return withUserTx(db, member, async (tx): Promise<Result<ClientListDto>> => {
    if (q.length >= 2) {
      const ids = await similarClientIds(tx, member.orgId, q, SEARCH_LIMIT, book);
      const found = await tx.client.findMany({ where: { orgId: member.orgId, id: { in: ids } }, select: CLIENT_SELECT });
      const order = new Map(ids.map((id, index) => [id, index]));
      const rows = await withPolicyStats(tx, member.orgId, found.toSorted((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0)));
      const nearest = rows.length === 0 ? await nearestClientNames(tx, member.orgId, q, book) : [];
      return ok({ rows, nextCursor: null, nearest });
    }
    const page = await tx.client.findMany({
      where: {
        orgId: member.orgId,
        ...(book === null ? {} : { advisorId: book }),
        ...(after === null ? {} : { OR: [{ displayName: { gt: after.name } }, { displayName: after.name, id: { gt: after.id } }] }),
      },
      select: CLIENT_SELECT,
      orderBy: [{ displayName: "asc" }, { id: "asc" }],
      take: CLIENT_PAGE_SIZE + 1,
    });
    const rows = await withPolicyStats(tx, member.orgId, page.slice(0, CLIENT_PAGE_SIZE));
    const last = page[CLIENT_PAGE_SIZE - 1];
    const nextCursor = page.length > CLIENT_PAGE_SIZE && last !== undefined ? await signCursor(cursorSecret, scope, { name: last.displayName, id: last.id }) : null;
    return ok({ rows, nextCursor, nearest: [] });
  });
}

export interface ClientDetailDto extends ClientRowDto {
  /** False for an advisor reading a colleague's client through a held policy (ADR 0021, QA-06). */
  canEdit: boolean;
  email: string | null;
  phone: string | null;
  policies: {
    id: string;
    policyNumber: string;
    insurerCode: string;
    insurerName: string;
    productLine: string;
    status: "active" | "ended";
    premiumAnnualMinor: number;
    noticeDeadline: string | null;
  }[];
}

export async function getClientDetail(db: Db, member: MemberContext, rawId: unknown): Promise<Result<ClientDetailDto>> {
  const id = z.uuid().safeParse(rawId);
  if (!id.success) {
    return fail("NOT_FOUND");
  }
  return withUserTx(db, member, async (tx): Promise<Result<ClientDetailDto>> => {
    const client = await tx.client.findFirst({ where: { id: id.data, orgId: member.orgId }, select: { ...CLIENT_SELECT, email: true, phone: true } });
    if (client === null) {
      return fail("NOT_FOUND");
    }
    const [[row], policies] = await Promise.all([
      withPolicyStats(tx, member.orgId, [client]),
      tx.policy.findMany({
        where: { orgId: member.orgId, clientId: client.id },
        select: { id: true, policyNumber: true, productLine: true, status: true, premiumAnnualMinor: true, noticeDeadline: true, insurer: { select: { shortCode: true, name: true } } },
        orderBy: [{ status: "asc" }, { noticeDeadline: { sort: "asc", nulls: "last" } }, { id: "asc" }],
        take: 200,
      }),
    ]);
    if (row === undefined) {
      return fail("NOT_FOUND");
    }
    return ok({
      ...row,
      canEdit: member.role !== "advisor" || row.advisorId === member.advisorId,
      email: client.email,
      phone: client.phone,
      policies: policies.map((policy) => ({
        id: policy.id,
        policyNumber: policy.policyNumber,
        insurerCode: policy.insurer.shortCode,
        insurerName: policy.insurer.name,
        productLine: policy.productLine,
        status: policy.status,
        premiumAnnualMinor: minorToNumber(policy.premiumAnnualMinor),
        noticeDeadline: policy.noticeDeadline === null ? null : dayOf(policy.noticeDeadline),
      })),
    });
  });
}

function advisorMayUse(member: MemberContext, advisorId: string): boolean {
  return member.role !== "advisor" || member.advisorId === advisorId;
}

export async function createClient(db: Db, member: MemberContext, raw: unknown): Promise<Result<{ id: string }>> {
  const parsed = clientInputSchema.safeParse(raw);
  if (!parsed.success) {
    return fail("VALIDATION", fieldErrorsOf(parsed.error));
  }
  const { advisorId, client } = parsed.data;
  if (!advisorMayUse(member, advisorId)) {
    return fail("VALIDATION", { advisorId: ["advisor_own"] });
  }
  return withUserTx(db, member, async (tx): Promise<Result<{ id: string }>> => {
    if ((await tx.advisor.findFirst({ where: { id: advisorId, orgId: member.orgId, active: true }, select: { id: true } })) === null) {
      return fail("VALIDATION", { advisorId: ["advisor_required"] });
    }
    const created = await tx.client.create({ data: { orgId: member.orgId, advisorId, ...client }, select: { id: true } });
    await recordAudit(tx, member, { action: "client.create", subjectType: "client", subjectId: created.id });
    return ok({ id: created.id });
  });
}

/** Edits a client against the version the user opened; a moved-on row is VERSION_CONFLICT. */
export async function updateClient(db: Db, member: MemberContext, raw: unknown): Promise<Result<{ id: string }>> {
  const parsed = updateClientInputSchema.safeParse(raw);
  if (!parsed.success) {
    return fail("VALIDATION", fieldErrorsOf(parsed.error));
  }
  const { id, version, advisorId, client } = parsed.data;
  if (!advisorMayUse(member, advisorId)) {
    return fail("VALIDATION", { advisorId: ["advisor_own"] });
  }
  try {
    return await withUserTx(db, member, async (tx): Promise<Result<{ id: string }>> => {
      const existing = await tx.client.findFirst({ where: { id, orgId: member.orgId }, select: { version: true, advisorId: true } });
      if (existing === null) {
        return fail("NOT_FOUND");
      }
      // A client read through a held policy (ADR 0021) is not the advisor's to edit (QA-06).
      if (member.role === "advisor" && existing.advisorId !== member.advisorId) {
        return fail("FORBIDDEN");
      }
      const { count } = await tx.client.updateMany({
        where: { id, orgId: member.orgId, version },
        data: { advisorId, ...client, version: { increment: 1 } },
      });
      if (count === 0) {
        return fail("VERSION_CONFLICT");
      }
      await recordAudit(tx, member, { action: "client.update", subjectType: "client", subjectId: id });
      return ok({ id });
    });
  } catch (error) {
    const code = expectedDbError(error);
    if (code === undefined) {
      throw error;
    }
    return fail(code);
  }
}

/** Who a client can belong to: active advisors (an advisor: only themselves). */
export async function clientAdvisorOptions(db: Db, member: MemberContext): Promise<{ id: string; name: string }[]> {
  const rows = await withUserTx(db, member, (tx) =>
    tx.advisor.findMany({
      where: { orgId: member.orgId, active: true, ...(member.role === "advisor" ? { id: member.advisorId ?? "" } : {}) },
      select: { id: true, displayName: true },
      orderBy: [{ isHouse: "desc" }, { displayName: "asc" }],
    }),
  );
  return rows.map((row) => ({ id: row.id, name: row.displayName }));
}
