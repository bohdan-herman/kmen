import "server-only";

import { clientLookupSchema } from "@/features/clients/schemas";

import type { MemberContext } from "../auth/context";
import type { Db } from "../db/client";
import { type Tx, withUserTx } from "../db/tx";
import { fail, ok, type Result } from "../errors";

/*
 * Typo- and diacritics-tolerant client search (US-32, 04-screens §8:
 * "Dvorakova" finds "Dvořáková"). `unaccent` is not installed, so both sides
 * are folded with `translate()` over the Czech letters. The fold cannot use
 * the trigram GIN index; the scan is bounded by the org's clients (index on
 * org_id) and RLS. Runs inside the caller's `withUserTx`.
 */
const CZECH_ACCENTED = "áäčďéěëíňóöřšťúůüýžÁÄČĎÉĚËÍŇÓÖŘŠŤÚŮÜÝŽ";
const CZECH_PLAIN = "aacdeeeinoorstuuuyzAACDEEEINOORSTUUUYZ";

/** The same fold in JS, for the LIKE pattern. */
export function foldCzech(value: string): string {
  return [...value].map((char) => CZECH_PLAIN[CZECH_ACCENTED.indexOf(char)] ?? char).join("");
}

export async function similarClientIds(tx: Tx, orgId: string, q: string, limit = 500): Promise<string[]> {
  const folded = foldCzech(q);
  const pattern = `%${folded.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT s.id
    FROM (
      SELECT c.id::text AS id, translate(c.display_name, ${CZECH_ACCENTED}, ${CZECH_PLAIN}) AS name
      FROM public.clients c
      WHERE c.org_id = ${orgId}::uuid
    ) s
    WHERE s.name % ${folded} OR s.name ILIKE ${pattern}
    ORDER BY similarity(s.name, ${folded}) DESC, s.id
    LIMIT ${limit}`;
  return rows.map((row) => row.id);
}

/** The closest names when nothing matched (04-screens §8: „Nejpodobnější: …“), however weak. */
export async function nearestClientNames(tx: Tx, orgId: string, q: string, limit = 2): Promise<string[]> {
  const folded = foldCzech(q);
  const rows = await tx.$queryRaw<{ display_name: string }[]>`
    SELECT c.display_name
    FROM public.clients c
    WHERE c.org_id = ${orgId}::uuid
      AND similarity(translate(c.display_name, ${CZECH_ACCENTED}, ${CZECH_PLAIN}), ${folded}) > 0.1
    ORDER BY similarity(translate(c.display_name, ${CZECH_ACCENTED}, ${CZECH_PLAIN}), ${folded}) DESC, c.id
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
    const ids = await similarClientIds(tx, member.orgId, parsed.data.q, 10);
    const found = await tx.client.findMany({
      where: { orgId: member.orgId, id: { in: ids } },
      select: { id: true, displayName: true, advisor: { select: { displayName: true } } },
    });
    const order = new Map(ids.map((id, index) => [id, index]));
    return found.toSorted((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
  });
  return ok(rows.map((row) => ({ id: row.id, name: row.displayName, advisorName: row.advisor.displayName })));
}
