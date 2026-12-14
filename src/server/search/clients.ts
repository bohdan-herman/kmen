import "server-only";

import { clientLookupSchema } from "@/features/clients/schemas";

import type { MemberContext } from "../auth/context";
import type { Db } from "../db/client";
import { type Tx, withUserTx } from "../db/tx";
import { fail, ok, type Result } from "../errors";
import { likeLiteral } from "./text";

/*
 * Typo- and diacritics-tolerant client search (US-32, 04-screens §8:
 * "Dvorakova" finds "Dvořáková"). `clients.name_search` is the generated
 * `app.fold_czech(display_name)` with its own trigram index
 * (`clients_name_search_trgm_idx`, migration 20261209161000); the query is
 * folded by the same SQL function, so both sides use one definition and the
 * `%` / ILIKE filters are index-backed. Runs inside the caller's `withUserTx`.
 */

/** `%q%` for ILIKE with the LIKE metacharacters escaped (the fold leaves them alone). */
function containsPattern(q: string): string {
  return `%${likeLiteral(q)}%`;
}

/**
 * The advisor whose own clients a list is limited to: an advisor's client list
 * and picker show their book, although RLS also lets them read the client of a
 * colleague's policy they hold (ADR 0021). Null for managers.
 */
export function clientBookOf(member: MemberContext): string | null {
  // An advisor membership always names an advisor identity; the nil UUID matches nothing.
  return member.role === "advisor" ? (member.advisorId ?? "00000000-0000-0000-0000-000000000000") : null;
}

/** Ids of the visible clients most similar to `q`; with `book`, only that advisor's own clients. */
export async function similarClientIds(tx: Tx, orgId: string, q: string, limit = 500, book: string | null = null): Promise<string[]> {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT c.id::text AS id
    FROM public.clients c
    WHERE c.org_id = ${orgId}::uuid
      AND (${book}::uuid IS NULL OR c.advisor_id = ${book}::uuid)
      AND (c.name_search % app.fold_czech(${q}) OR c.name_search ILIKE app.fold_czech(${containsPattern(q)}))
    ORDER BY similarity(c.name_search, app.fold_czech(${q})) DESC, c.id
    LIMIT ${limit}`;
  return rows.map((row) => row.id);
}

/** The closest names when nothing matched (04-screens §8: „Nejpodobnější: …“), however weak. */
export async function nearestClientNames(tx: Tx, orgId: string, q: string, book: string | null, limit = 2): Promise<string[]> {
  const rows = await tx.$queryRaw<{ display_name: string }[]>`
    SELECT c.display_name
    FROM public.clients c
    WHERE c.org_id = ${orgId}::uuid
      AND (${book}::uuid IS NULL OR c.advisor_id = ${book}::uuid)
      AND similarity(c.name_search, app.fold_czech(${q})) > 0.1
    ORDER BY similarity(c.name_search, app.fold_czech(${q})) DESC, c.id
    LIMIT ${limit}`;
  return rows.map((row) => row.display_name);
}

export interface ClientOptionDto {
  id: string;
  name: string;
  advisorName: string;
}

/** The client picker of the policy form: up to 10 similar names with their advisor. */
export async function lookupClients(db: Db, member: MemberContext, raw: unknown): Promise<Result<ClientOptionDto[]>> {
  const parsed = clientLookupSchema.safeParse(raw);
  if (!parsed.success) {
    return fail("VALIDATION");
  }
  const rows = await withUserTx(db, member, async (tx) => {
    const ids = await similarClientIds(tx, member.orgId, parsed.data.q, 10, clientBookOf(member));
    const found = await tx.client.findMany({
      where: { orgId: member.orgId, id: { in: ids } },
      select: { id: true, displayName: true, advisor: { select: { displayName: true } } },
    });
    const order = new Map(ids.map((id, index) => [id, index]));
    return found.toSorted((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
  });
  return ok(rows.map((row) => ({ id: row.id, name: row.displayName, advisorName: row.advisor.displayName })));
}
