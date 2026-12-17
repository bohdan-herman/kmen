import "server-only";

import type { Tx } from "../db/tx";

/**
 * Search terms for `contains` filters (Prisma's `contains` is ILIKE
 * `%value%` and does not escape): the LIKE metacharacters `\`, `%` and `_`
 * are escaped so a search for "%" matches a percent sign, not every row
 * (QA-05, QA-13).
 */
export function likeLiteral(q: string): string {
  return q.replace(/[\\%_]/g, (char) => `\\${char}`);
}

/**
 * The query folded by `app.fold_czech` — the same SQL function that fills the
 * generated `*_search` columns — so "dvorak" matches "Dvořák" (04-screens §8,
 * QA-10). One definition, in the database.
 */
export async function foldCzech(tx: Tx, q: string): Promise<string> {
  const [row] = await tx.$queryRaw<{ folded: string }[]>`SELECT app.fold_czech(${q}) AS folded`;
  return row?.folded ?? q;
}
