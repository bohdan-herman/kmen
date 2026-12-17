import "server-only";

import type { Tx } from "@/server/db/tx";

/**
 * Per-advisor totals of one period (ADR 0010, architecture §7.4): matched
 * lines by the advisor recorded at match time, the period's adjustments, and
 * the split in force on the period's first day (house book: 0 — the office
 * keeps it). The advisor share uses `app.commission_minor`, the SQL twin of
 * `advisorShareMinor` in `../payout.ts`. The close inserts exactly these rows
 * as snapshots; the preview and the advisor's estimate read them live. Under
 * RLS an advisor sees only their own lines, adjustments and split, so the
 * same query gives an advisor their own row only.
 */

export interface AdvisorTotalsRow {
  advisor_id: string;
  display_name: string;
  is_house: boolean;
  gross_commission_minor: bigint;
  clawbacks_minor: bigint;
  adjustments_minor: bigint;
  split_bp: number;
  advisor_share_minor: bigint;
  line_count: number;
}

export async function advisorTotals(tx: Tx, orgId: string, periodId: string, advisorId: string | null = null): Promise<AdvisorTotalsRow[]> {
  return tx.$queryRaw<AdvisorTotalsRow[]>`
    WITH period AS (
      SELECT p.id, p.month FROM public.periods p WHERE p.org_id = ${orgId}::uuid AND p.id = ${periodId}::uuid
    ),
    lines AS (
      SELECT l.advisor_id,
             coalesce(sum(l.amount_minor) FILTER (WHERE l.kind <> 'clawback'), 0)::bigint AS gross,
             coalesce(sum(l.amount_minor) FILTER (WHERE l.kind = 'clawback'), 0)::bigint AS clawbacks,
             count(*)::int AS line_count
      FROM public.statement_lines l, period
      WHERE l.org_id = ${orgId}::uuid AND l.period = period.month
        AND l.match_status = 'matched' AND l.advisor_id IS NOT NULL
      GROUP BY l.advisor_id
    ),
    adjustments AS (
      SELECT a.advisor_id, sum(a.amount_minor)::bigint AS total
      FROM public.adjustments a, period
      WHERE a.org_id = ${orgId}::uuid AND a.period_id = period.id
      GROUP BY a.advisor_id
    ),
    splits AS (
      SELECT DISTINCT ON (s.advisor_id) s.advisor_id, s.split_bp
      FROM public.advisor_splits s, period
      WHERE s.org_id = ${orgId}::uuid AND s.effective_from <= period.month
      ORDER BY s.advisor_id, s.effective_from DESC
    ),
    totals AS (
      SELECT a.id AS advisor_id, a.display_name, a.is_house,
             coalesce(l.gross, 0)::bigint AS gross_commission_minor,
             coalesce(l.clawbacks, 0)::bigint AS clawbacks_minor,
             coalesce(j.total, 0)::bigint AS adjustments_minor,
             CASE WHEN a.is_house THEN 0 ELSE coalesce(s.split_bp, 0) END AS split_bp,
             coalesce(l.line_count, 0) AS line_count
      FROM public.advisors a
      LEFT JOIN lines l ON l.advisor_id = a.id
      LEFT JOIN adjustments j ON j.advisor_id = a.id
      LEFT JOIN splits s ON s.advisor_id = a.id
      WHERE a.org_id = ${orgId}::uuid
        AND (l.advisor_id IS NOT NULL OR j.advisor_id IS NOT NULL)
        AND (${advisorId}::uuid IS NULL OR a.id = ${advisorId}::uuid)
    )
    SELECT t.*, (app.commission_minor(t.gross_commission_minor + t.clawbacks_minor, t.split_bp) + t.adjustments_minor)::bigint AS advisor_share_minor
    FROM totals t
    ORDER BY t.is_house, t.display_name, t.advisor_id`;
}

/** The advisor-facing number: bigint haléře as a safe integer (ADR 0010, DTO boundary). */
export function minor(value: bigint): number {
  const result = Number(value);
  if (!Number.isSafeInteger(result)) {
    throw new RangeError("amount outside the safe integer range");
  }
  return result;
}
