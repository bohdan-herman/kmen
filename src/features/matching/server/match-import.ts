import "server-only";

import { lineContentHash, type LineKind } from "@/features/imports/schemas";
import type { Tx } from "@/server/db/tx";
import { PermanentJobError } from "@/server/jobs/consumer";
import { type NormalizationRule, policyKey } from "@/shared/policy-key";

import { MATCH_STEPS } from "../schemas";
import { NOT_IN_BOOK_GROUP, ruleGroupKey, suggestRules } from "../suggest-rules";

/**
 * One matching run over one statement import (ADR 0009), as set-based SQL in
 * the caller's transaction — the job runs it through `withUserTx` as its
 * actor with `JOB_TX_LIMITS`, so RLS applies to every statement. Re-running
 * it on the same import gives the same lines and the same open exceptions:
 * automatic results are reset first, exceptions are keyed by `dedupe_key`
 * (`ON CONFLICT DO NOTHING`), resolved ones are kept, manual matches stay.
 *
 * Steps (progress "krok n z 8"):
 * 1. lock the import, recompute keys if the insurer's rules changed, reset;
 * 2. exact key → matched (`normalized`) with the raw value, key and rules;
 * 3. duplicates of lines seen in an earlier import → ignored + exception;
 * 4. expected commission from the agreement in force → amount mismatches;
 * 5. clawbacks checked against the policy's end and the clawback method;
 * 6. rule suggestions (TypeScript), then name-similarity suggestions, then
 *    unknown policies;
 * 7. missing payments of instalments due in the period;
 * 8. counters and status `ready`.
 * Steps 4–5 check automatic matches only: a manual or confirmed match was
 * checked by the person who made it (the inbox actions, M4).
 * Rule suggestions run before the fuzzy ones: a rule that turns a number
 * into a key of the book is stronger evidence than a similar client name,
 * and it keeps the lines of a format change in one group (US-23).
 */

export interface MatchSummary {
  totalLines: number;
  matched: number;
  exceptions: number;
  exceptionsByKind: Partial<Record<string, number>>;
}

interface LockedImport {
  status: string;
  insurer_id: string;
  period: string;
  rules_version: number;
  period_status: string | null;
}

interface KeyedLine {
  id: string;
  policy_number_raw: string;
  policy_key: string;
  content_hash: string;
  kind: LineKind;
  line_date: string | null;
  amount_minor: bigint;
  premium_base_minor: bigint | null;
  vehicle_ref: string | null;
  months_in_force: number | null;
}

export type StepReporter = (step: number) => Promise<void>;

async function activeRules(tx: Tx, orgId: string, insurerId: string): Promise<NormalizationRule[]> {
  return tx.normalizationRule.findMany({
    where: { orgId, insurerId, active: true },
    select: { op: true, arg: true },
    orderBy: [{ position: "asc" }, { id: "asc" }],
  });
}

/**
 * Recomputes the policy key and content hash of every automatically matched
 * line with the insurer's current rules (after a rule change, US-23).
 * Manual and confirmed matches keep theirs.
 */
async function recomputeKeys(tx: Tx, importId: string, rules: readonly NormalizationRule[]): Promise<void> {
  const lines = await tx.$queryRaw<KeyedLine[]>`
    SELECT id, policy_number_raw, policy_key, content_hash, kind::text AS kind,
           to_char(line_date, 'YYYY-MM-DD') AS line_date, amount_minor, premium_base_minor, vehicle_ref, months_in_force
    FROM public.statement_lines
    WHERE import_id = ${importId}::uuid AND (match_method IS NULL OR match_method = 'normalized')`;
  const ids: string[] = [];
  const keys: string[] = [];
  const hashes: string[] = [];
  for (const line of lines) {
    const key = policyKey(line.policy_number_raw, rules);
    if (key === line.policy_key) {
      continue;
    }
    ids.push(line.id);
    keys.push(key);
    hashes.push(
      await lineContentHash(
        {
          kind: line.kind,
          lineDate: line.line_date,
          amountMinor: Number(line.amount_minor),
          premiumBaseMinor: line.premium_base_minor === null ? null : Number(line.premium_base_minor),
          vehicleRef: line.vehicle_ref,
          monthsInForce: line.months_in_force,
        },
        key,
      ),
    );
  }
  if (ids.length > 0) {
    await tx.$executeRaw`
      UPDATE public.statement_lines l
      SET policy_key = v.key, content_hash = v.hash
      FROM unnest(${ids}::uuid[], ${keys}::text[], ${hashes}::text[]) AS v(id, key, hash)
      WHERE l.id = v.id`;
  }
}

async function lockImport(tx: Tx, orgId: string, importId: string): Promise<LockedImport> {
  const [locked] = await tx.$queryRaw<LockedImport[]>`
    SELECT i.status::text AS status, i.insurer_id, to_char(i.period, 'YYYY-MM-DD') AS period, i.rules_version, p.status::text AS period_status
    FROM public.statement_imports i
    LEFT JOIN public.periods p ON p.org_id = i.org_id AND p.month = i.period
    WHERE i.id = ${importId}::uuid AND i.org_id = ${orgId}::uuid
    FOR UPDATE OF i`;
  if (locked === undefined) {
    throw new PermanentJobError("import_not_found");
  }
  if (locked.status !== "matching" && locked.status !== "ready") {
    throw new PermanentJobError("import_not_matchable");
  }
  if (locked.period_status === "closed") {
    throw new PermanentJobError("period_closed");
  }
  return locked;
}

async function reset(tx: Tx, importId: string): Promise<void> {
  await tx.$executeRaw`DELETE FROM public.exceptions WHERE import_id = ${importId}::uuid AND status = 'open'`;
  await tx.$executeRaw`
    UPDATE public.statement_lines
    SET match_status = 'unmatched', match_method = NULL, match_reason = NULL,
        policy_id = NULL, advisor_id = NULL, expected_amount_minor = NULL
    WHERE import_id = ${importId}::uuid
      AND (match_method IS NULL OR match_method = 'normalized')
      AND (match_status <> 'unmatched' OR match_reason IS NOT NULL OR policy_id IS NOT NULL)`;
}

async function matchExactKey(tx: Tx, importId: string, rulesVersion: number, rules: readonly NormalizationRule[]): Promise<void> {
  await tx.$executeRaw`
    UPDATE public.statement_lines l
    SET match_status = 'matched', match_method = 'normalized', policy_id = p.id, advisor_id = p.advisor_id,
        match_reason = jsonb_build_object('step', 'key', 'raw', l.policy_number_raw, 'key', l.policy_key,
                                          'rulesVersion', ${rulesVersion}::int, 'rules', ${JSON.stringify(rules)}::jsonb)
    FROM public.policies p
    WHERE l.import_id = ${importId}::uuid AND l.match_status = 'unmatched' AND l.match_method IS NULL
      AND p.org_id = l.org_id AND p.insurer_id = l.insurer_id AND p.policy_key = l.policy_key`;
}

async function flagDuplicates(tx: Tx, importId: string, rulesVersion: number): Promise<void> {
  await tx.$executeRaw`
    WITH earlier AS (
      SELECT DISTINCT ON (l.id) l.id AS line_id, d.id AS dup_line_id, d.import_id AS dup_import_id,
             to_char(d.period, 'YYYY-MM') AS dup_period
      FROM public.statement_lines l
      JOIN public.statement_lines d
        ON d.org_id = l.org_id AND d.insurer_id = l.insurer_id AND d.content_hash = l.content_hash AND d.import_id <> l.import_id
      JOIN public.statement_imports di ON di.id = d.import_id AND di.org_id = d.org_id
      WHERE l.import_id = ${importId}::uuid
        AND (l.match_method IS NULL OR l.match_method = 'normalized')
        AND di.status IN ('received', 'matching', 'ready')
        AND di.created_at < (SELECT created_at FROM public.statement_imports WHERE id = ${importId}::uuid)
      ORDER BY l.id, di.created_at, d.line_no
    )
    UPDATE public.statement_lines l
    SET match_status = 'ignored', match_method = NULL, policy_id = NULL, advisor_id = NULL, expected_amount_minor = NULL,
        match_reason = jsonb_build_object('step', 'duplicate', 'raw', l.policy_number_raw, 'key', l.policy_key,
                                          'rulesVersion', ${rulesVersion}::int, 'duplicateOfLineId', e.dup_line_id,
                                          'duplicateOfImportId', e.dup_import_id, 'duplicateOfPeriod', e.dup_period)
    FROM earlier e
    WHERE l.id = e.line_id`;
  await tx.$executeRaw`
    INSERT INTO public.exceptions (org_id, import_id, insurer_id, period, kind, group_key, dedupe_key,
                                   line_id, policy_id, advisor_id, actual_amount_minor, detail, updated_at)
    SELECT l.org_id, l.import_id, l.insurer_id, l.period, 'duplicate_line', 'duplicate_line', 'duplicate_line:' || l.id,
           l.id, d.policy_id, d.advisor_id, l.amount_minor, l.match_reason, now()
    FROM public.statement_lines l
    -- The ignored line pays nobody; the exception names the policy of the line it repeats.
    LEFT JOIN public.statement_lines d ON d.id = (l.match_reason ->> 'duplicateOfLineId')::uuid AND d.org_id = l.org_id
    WHERE l.import_id = ${importId}::uuid AND l.match_status = 'ignored' AND l.match_reason ->> 'step' = 'duplicate'
    ON CONFLICT (org_id, dedupe_key) DO NOTHING`;
}

async function checkExpectedAmounts(tx: Tx, importId: string, rulesVersion: number): Promise<void> {
  await tx.$executeRaw`
    WITH calc AS (
      SELECT l.id, a.id AS agreement_id, d.month_offset,
             CASE WHEN l.kind = 'acquisition' AND a.acquisition_bp IS NOT NULL THEN 'acquisition'
                  WHEN d.month_offset < 12 THEN 'first_year' ELSE 'renewal' END AS basis,
             CASE WHEN l.kind = 'acquisition' AND a.acquisition_bp IS NOT NULL THEN a.acquisition_bp
                  WHEN d.month_offset < 12 THEN a.first_year_rate_bp ELSE a.renewal_rate_bp END AS rate_bp,
             coalesce(l.premium_base_minor,
                      CASE WHEN l.kind = 'acquisition' THEN p.premium_annual_minor
                           ELSE app.instalment_minor(p.premium_annual_minor, p.payment_frequency, p.vehicle_count) END) AS base_minor
      FROM public.statement_lines l
      JOIN public.policies p ON p.id = l.policy_id AND p.org_id = l.org_id
      CROSS JOIN LATERAL (
        SELECT coalesce(l.line_date, l.period) AS on_day,
               app.month_index(coalesce(l.line_date, l.period)) - app.month_index(p.start_date) AS month_offset
      ) d
      JOIN LATERAL (
        SELECT a.id, a.first_year_rate_bp, a.renewal_rate_bp, a.acquisition_bp
        FROM public.commission_agreements a
        WHERE a.org_id = l.org_id AND a.insurer_id = l.insurer_id AND a.product_line = p.product_line
          AND a.effective_from <= d.on_day AND (a.effective_to IS NULL OR a.effective_to > d.on_day)
        ORDER BY a.effective_from DESC
        LIMIT 1
      ) a ON true
      WHERE l.import_id = ${importId}::uuid AND l.match_status = 'matched' AND l.match_method = 'normalized' AND l.amount_minor >= 0 AND l.kind <> 'clawback'
    )
    UPDATE public.statement_lines l
    SET expected_amount_minor = app.commission_minor(c.base_minor, c.rate_bp),
        match_reason = coalesce(l.match_reason, '{}'::jsonb) || jsonb_build_object('expected', jsonb_build_object(
          'agreementId', c.agreement_id, 'basis', c.basis, 'rateBp', c.rate_bp, 'baseMinor', c.base_minor,
          'policyYear', c.month_offset / 12 + 1, 'expectedMinor', app.commission_minor(c.base_minor, c.rate_bp)))
    FROM calc c
    WHERE l.id = c.id`;
  await tx.$executeRaw`
    INSERT INTO public.exceptions (org_id, import_id, insurer_id, period, kind, group_key, dedupe_key, line_id, policy_id,
                                   advisor_id, expected_amount_minor, actual_amount_minor, amount_delta_minor, detail, updated_at)
    SELECT l.org_id, l.import_id, l.insurer_id, l.period, 'amount_mismatch', 'amount_mismatch', 'amount_mismatch:' || l.id,
           l.id, l.policy_id, l.advisor_id, l.expected_amount_minor, l.amount_minor, l.amount_minor - l.expected_amount_minor,
           (l.match_reason -> 'expected') || jsonb_build_object('toleranceMinor', app.tolerance_minor(l.expected_amount_minor),
                                                                'rulesVersion', ${rulesVersion}::int),
           now()
    FROM public.statement_lines l
    WHERE l.import_id = ${importId}::uuid AND l.match_status = 'matched' AND l.match_method = 'normalized' AND l.amount_minor >= 0 AND l.kind <> 'clawback'
      AND l.expected_amount_minor IS NOT NULL
      AND abs(l.amount_minor - l.expected_amount_minor) > app.tolerance_minor(l.expected_amount_minor)
    ON CONFLICT (org_id, dedupe_key) DO NOTHING`;
}

async function checkClawbacks(tx: Tx, importId: string): Promise<void> {
  await tx.$executeRaw`
    WITH c AS (
      SELECT l.id, l.amount_minor, p.status AS policy_status, p.end_date, p.end_reason, a.id AS agreement_id,
             a.clawback_method, a.clawback_window_months, m.months, cap.months AS cap_months,
             CASE WHEN a.clawback_method = 'zdpz_50_pro_rata' THEN coalesce(a.legal_rule_code, 'CZ-ZDPZ-50') ELSE a.legal_rule_code END AS legal_rule_code,
             CASE
               WHEN p.status = 'active' OR p.end_date IS NULL OR a.id IS NULL THEN NULL
               WHEN a.clawback_method = 'none' THEN 0::bigint
               WHEN a.clawback_method = 'full_within' THEN CASE WHEN m.months < a.clawback_window_months THEN fy.paid ELSE 0::bigint END
               WHEN a.clawback_method = 'linear' THEN app.linear_clawback_minor(fy.paid, m.months, a.clawback_window_months)
               WHEN p.end_reason = 'insured_event' OR p.payment_frequency = 'single' THEN 0::bigint
               ELSE app.zdpz_clawback_minor(app.commission_minor(p.premium_annual_minor, coalesce(a.acquisition_bp, 0)), m.months, coalesce(cap.months, 60))
             END AS returned_minor
      FROM public.statement_lines l
      JOIN public.policies p ON p.id = l.policy_id AND p.org_id = l.org_id
      CROSS JOIN LATERAL (
        SELECT CASE WHEN p.end_date IS NULL THEN NULL ELSE app.started_months(p.start_date, p.end_date) END AS months
      ) m
      LEFT JOIN LATERAL (
        SELECT a.id, a.first_year_rate_bp, a.acquisition_bp, a.clawback_method, a.clawback_window_months, a.legal_rule_code
        FROM public.commission_agreements a
        WHERE a.org_id = p.org_id AND a.insurer_id = p.insurer_id AND a.product_line = p.product_line
          AND a.effective_from <= p.start_date AND (a.effective_to IS NULL OR a.effective_to > p.start_date)
        ORDER BY a.effective_from DESC
        LIMIT 1
      ) a ON true
      CROSS JOIN LATERAL (
        SELECT app.first_year_instalments(p.start_date, coalesce(p.end_date, p.start_date), p.payment_frequency)
               * app.commission_minor(app.instalment_minor(p.premium_annual_minor, p.payment_frequency, 1), coalesce(a.first_year_rate_bp, 0)) AS paid
      ) fy
      LEFT JOIN LATERAL (
        SELECT (r.params ->> 'months')::int AS months
        FROM public.legal_rules r
        WHERE r.code = 'CZ-ZDPZ-50' AND p.end_date IS NOT NULL
          AND r.effective_from <= p.end_date AND (r.effective_to IS NULL OR r.effective_to > p.end_date)
        ORDER BY r.effective_from DESC
        LIMIT 1
      ) cap ON true
      WHERE l.import_id = ${importId}::uuid AND l.match_status = 'matched' AND l.match_method = 'normalized' AND (l.amount_minor < 0 OR l.kind = 'clawback')
    )
    UPDATE public.statement_lines l
    SET expected_amount_minor = -c.returned_minor,
        match_reason = coalesce(l.match_reason, '{}'::jsonb) || jsonb_build_object('clawback', jsonb_build_object(
          'verdict', CASE
                       WHEN c.policy_status = 'active' OR c.end_date IS NULL THEN 'policy_active'
                       WHEN c.agreement_id IS NULL THEN 'no_agreement'
                       WHEN abs(c.amount_minor + c.returned_minor) <= app.tolerance_minor(-c.returned_minor) THEN 'ok'
                       WHEN c.returned_minor = 0 THEN 'nothing_due'
                       ELSE 'amount'
                     END,
          'method', c.clawback_method, 'windowMonths', c.clawback_window_months, 'monthsInForce', c.months,
          'capMonths', c.cap_months, 'legalRuleCode', c.legal_rule_code, 'endDate', c.end_date,
          'endReason', c.end_reason, 'expectedMinor', -c.returned_minor))
    FROM c
    WHERE l.id = c.id`;
  await tx.$executeRaw`
    INSERT INTO public.exceptions (org_id, import_id, insurer_id, period, kind, group_key, dedupe_key, line_id, policy_id,
                                   advisor_id, expected_amount_minor, actual_amount_minor, amount_delta_minor, detail, updated_at)
    SELECT l.org_id, l.import_id, l.insurer_id, l.period, 'unexpected_clawback', 'unexpected_clawback',
           'unexpected_clawback:' || l.id, l.id, l.policy_id, l.advisor_id, l.expected_amount_minor, l.amount_minor,
           l.amount_minor - l.expected_amount_minor, l.match_reason -> 'clawback', now()
    FROM public.statement_lines l
    WHERE l.import_id = ${importId}::uuid AND l.match_status = 'matched' AND l.match_method = 'normalized'
      AND l.match_reason -> 'clawback' ->> 'verdict' <> 'ok'
    ON CONFLICT (org_id, dedupe_key) DO NOTHING`;
}

async function suggestFromRules(tx: Tx, orgId: string, importId: string, insurerId: string, rulesVersion: number, rules: readonly NormalizationRule[]): Promise<void> {
  const unknown = await tx.$queryRaw<{ id: string; policy_number_raw: string }[]>`
    SELECT id, policy_number_raw FROM public.statement_lines
    WHERE import_id = ${importId}::uuid AND match_status = 'unmatched'`;
  if (unknown.length === 0) {
    return;
  }
  const book = await tx.policy.findMany({ where: { orgId, insurerId }, select: { id: true, policyKey: true } });
  const policyByKey = new Map(book.map((policy) => [policy.policyKey, policy.id]));
  const suggestions = suggestRules(
    unknown.map((line) => ({ lineId: line.id, policyNumberRaw: line.policy_number_raw })),
    rules,
    new Set(policyByKey.keys()),
  );
  for (const suggestion of suggestions) {
    const lineIds = suggestion.lines.map((line) => line.lineId);
    const policyIds = suggestion.lines.map((line) => policyByKey.get(line.policyKey) ?? null);
    await tx.$executeRaw`
      UPDATE public.statement_lines l
      SET match_reason = jsonb_build_object('step', 'rule_suggestion', 'raw', l.policy_number_raw, 'key', l.policy_key,
                                            'rulesVersion', ${rulesVersion}::int, 'suggestedRules', ${JSON.stringify(suggestion.rules)}::jsonb,
                                            'candidatePolicyId', v.policy_id)
      FROM unnest(${lineIds}::uuid[], ${policyIds}::uuid[]) AS v(line_id, policy_id)
      WHERE l.id = v.line_id`;
    await tx.$executeRaw`
      INSERT INTO public.exceptions (org_id, import_id, insurer_id, period, kind, group_key, dedupe_key, line_id, policy_id,
                                     advisor_id, actual_amount_minor, detail, updated_at)
      SELECT l.org_id, l.import_id, l.insurer_id, l.period, 'unknown_policy', ${ruleGroupKey(insurerId, suggestion.rules)},
             'unknown_policy:' || l.id, l.id, p.id, p.advisor_id, l.amount_minor,
             l.match_reason || jsonb_build_object('suggestionLineCount', ${lineIds.length}::int), now()
      FROM public.statement_lines l
      LEFT JOIN public.policies p ON p.id = (l.match_reason ->> 'candidatePolicyId')::uuid AND p.org_id = l.org_id
      WHERE l.id = ANY(${lineIds}::uuid[])
      ON CONFLICT (org_id, dedupe_key) DO NOTHING`;
  }
}

async function suggestFromNames(tx: Tx, importId: string, rulesVersion: number): Promise<void> {
  // Best candidate of the same insurer by client-name trigram similarity with
  // the premium within 2 %; only a clear winner (≥ 0.6, ≥ 0.1 ahead) is
  // suggested, and never accepted automatically (ADR 0009 step 6).
  await tx.$executeRaw`
    WITH pending AS (
      SELECT l.id, l.org_id, l.insurer_id, l.client_name_raw, l.premium_base_minor
      FROM public.statement_lines l
      WHERE l.import_id = ${importId}::uuid AND l.match_status = 'unmatched' AND l.client_name_raw IS NOT NULL
        AND l.match_reason IS NULL
    ), scored AS (
      SELECT pe.id AS line_id, p.id AS policy_id, public.similarity(c.display_name, pe.client_name_raw) AS score,
             app.instalment_minor(p.premium_annual_minor, p.payment_frequency, p.vehicle_count) AS instalment_minor,
             pe.premium_base_minor
      FROM pending pe
      JOIN public.clients c ON c.org_id = pe.org_id AND c.display_name OPERATOR(public.%) pe.client_name_raw
      JOIN public.policies p ON p.org_id = c.org_id AND p.client_id = c.id AND p.insurer_id = pe.insurer_id
    ), eligible AS (
      SELECT s.*, row_number() OVER (PARTITION BY s.line_id ORDER BY s.score DESC, s.policy_id) AS rank
      FROM scored s
      WHERE s.premium_base_minor IS NULL OR abs(s.premium_base_minor - s.instalment_minor) * 50 <= s.instalment_minor
    ), best AS (
      SELECT b.line_id, b.policy_id, b.score, b.instalment_minor, b.premium_base_minor, r.score AS runner_up
      FROM eligible b
      LEFT JOIN eligible r ON r.line_id = b.line_id AND r.rank = 2
      WHERE b.rank = 1 AND b.score >= 0.6 AND (r.score IS NULL OR b.score - r.score >= 0.1)
    )
    UPDATE public.statement_lines l
    SET match_status = 'suggested',
        match_reason = jsonb_build_object('step', 'suggestion', 'raw', l.policy_number_raw, 'key', l.policy_key,
                                          'rulesVersion', ${rulesVersion}::int, 'candidatePolicyId', b.policy_id,
                                          'nameScore', round(b.score::numeric, 3), 'runnerUpScore', round(b.runner_up::numeric, 3),
                                          'premiumBaseMinor', b.premium_base_minor, 'instalmentMinor', b.instalment_minor)
    FROM best b
    WHERE l.id = b.line_id`;
  await tx.$executeRaw`
    INSERT INTO public.exceptions (org_id, import_id, insurer_id, period, kind, group_key, dedupe_key, line_id, policy_id,
                                   advisor_id, actual_amount_minor, detail, updated_at)
    SELECT l.org_id, l.import_id, l.insurer_id, l.period, 'suggested_match', 'suggested_match', 'suggested_match:' || l.id,
           l.id, p.id, p.advisor_id, l.amount_minor, l.match_reason, now()
    FROM public.statement_lines l
    JOIN public.policies p ON p.id = (l.match_reason ->> 'candidatePolicyId')::uuid AND p.org_id = l.org_id
    WHERE l.import_id = ${importId}::uuid AND l.match_status = 'suggested'
    ON CONFLICT (org_id, dedupe_key) DO NOTHING`;
  await tx.$executeRaw`
    UPDATE public.statement_lines l
    SET match_reason = jsonb_build_object('step', 'unknown', 'raw', l.policy_number_raw, 'key', l.policy_key, 'rulesVersion', ${rulesVersion}::int)
    WHERE l.import_id = ${importId}::uuid AND l.match_status = 'unmatched' AND l.match_reason IS NULL`;
  await tx.$executeRaw`
    INSERT INTO public.exceptions (org_id, import_id, insurer_id, period, kind, group_key, dedupe_key, line_id,
                                   actual_amount_minor, detail, updated_at)
    SELECT l.org_id, l.import_id, l.insurer_id, l.period, 'unknown_policy', ${NOT_IN_BOOK_GROUP}, 'unknown_policy:' || l.id,
           l.id, l.amount_minor, l.match_reason, now()
    FROM public.statement_lines l
    WHERE l.import_id = ${importId}::uuid AND l.match_status = 'unmatched' AND l.match_reason ->> 'step' = 'unknown'
    ON CONFLICT (org_id, dedupe_key) DO NOTHING`;
}

async function flagMissingPayments(tx: Tx, orgId: string, importId: string, insurerId: string, period: string): Promise<void> {
  const month = period.slice(0, 7);
  // A later statement of the same period may pay what an earlier one missed.
  await tx.$executeRaw`
    DELETE FROM public.exceptions e
    WHERE e.org_id = ${orgId}::uuid AND e.insurer_id = ${insurerId}::uuid AND e.period = ${period}::date
      AND e.kind = 'missing_payment' AND e.status = 'open' AND e.import_id <> ${importId}::uuid
      AND EXISTS (SELECT 1 FROM public.statement_lines m
                  WHERE m.org_id = e.org_id AND m.policy_id = e.policy_id AND m.period = e.period
                    AND m.match_status = 'matched' AND m.amount_minor > 0)`;
  await tx.$executeRaw`
    INSERT INTO public.exceptions (org_id, import_id, insurer_id, period, kind, group_key, dedupe_key, policy_id, advisor_id,
                                   expected_amount_minor, detail, updated_at)
    SELECT p.org_id, ${importId}::uuid, p.insurer_id, ${period}::date, 'missing_payment', 'missing_payment',
           'missing_payment:' || p.id || ':' || ${month}, p.id, p.advisor_id,
           app.commission_minor(i.instalment_minor, r.rate_bp),
           jsonb_build_object('agreementId', a.id, 'basis', r.basis, 'rateBp', r.rate_bp, 'baseMinor', i.instalment_minor,
                              'policyYear', d.month_offset / 12 + 1, 'frequency', p.payment_frequency,
                              'expectedMinor', app.commission_minor(i.instalment_minor, r.rate_bp)),
           now()
    FROM public.policies p
    CROSS JOIN LATERAL (SELECT app.month_index(${period}::date) - app.month_index(p.start_date) AS month_offset) d
    CROSS JOIN LATERAL (SELECT app.instalment_minor(p.premium_annual_minor, p.payment_frequency, 1) AS instalment_minor) i
    JOIN LATERAL (
      SELECT a.id, a.first_year_rate_bp, a.renewal_rate_bp
      FROM public.commission_agreements a
      WHERE a.org_id = p.org_id AND a.insurer_id = p.insurer_id AND a.product_line = p.product_line
        AND a.effective_from <= ${period}::date AND (a.effective_to IS NULL OR a.effective_to > ${period}::date)
      ORDER BY a.effective_from DESC
      LIMIT 1
    ) a ON true
    CROSS JOIN LATERAL (
      SELECT CASE WHEN d.month_offset < 12 THEN 'first_year' ELSE 'renewal' END AS basis,
             CASE WHEN d.month_offset < 12 THEN a.first_year_rate_bp ELSE a.renewal_rate_bp END AS rate_bp
    ) r
    WHERE p.org_id = ${orgId}::uuid AND p.insurer_id = ${insurerId}::uuid
      AND p.payment_frequency <> 'single'
      AND p.start_date < ${period}::date + interval '1 month'
      AND (p.end_date IS NULL OR p.end_date >= ${period}::date)
      AND d.month_offset >= 0
      -- nullif: the planner may evaluate this before the frequency filter; single premiums yield null, not a division by zero.
      AND d.month_offset % (12 / nullif(app.instalments_per_year(p.payment_frequency), 0)) = 0
      AND NOT EXISTS (SELECT 1 FROM public.statement_lines m
                      WHERE m.org_id = p.org_id AND m.policy_id = p.id AND m.period = ${period}::date
                        AND m.match_status = 'matched' AND m.amount_minor > 0)
      -- A pending suggestion (rule or name) already accounts for this policy's line.
      AND NOT EXISTS (SELECT 1 FROM public.exceptions e
                      WHERE e.org_id = p.org_id AND e.policy_id = p.id AND e.period = ${period}::date
                        AND e.status = 'open' AND e.kind IN ('unknown_policy', 'suggested_match'))
    ON CONFLICT (org_id, dedupe_key) DO NOTHING`;
}

async function finish(tx: Tx, importId: string, rulesVersion: number): Promise<MatchSummary> {
  await tx.$executeRaw`
    UPDATE public.statement_imports i
    SET status = 'ready', matched_at = now(), rules_version = ${rulesVersion}::int,
        matched_count = (SELECT count(*) FROM public.statement_lines l WHERE l.import_id = i.id AND l.match_status = 'matched'),
        exception_count = (SELECT count(*) FROM public.exceptions e WHERE e.import_id = i.id AND e.status = 'open')
    WHERE i.id = ${importId}::uuid`;
  const [counts] = await tx.$queryRaw<{ total: bigint; matched: bigint }[]>`
    SELECT count(*) AS total, count(*) FILTER (WHERE match_status = 'matched') AS matched
    FROM public.statement_lines WHERE import_id = ${importId}::uuid`;
  const kinds = await tx.exception.groupBy({ by: ["kind"], where: { importId, status: "open" }, _count: { _all: true } });
  const exceptionsByKind = Object.fromEntries(kinds.map((row) => [row.kind, row._count._all]));
  return {
    totalLines: Number(counts?.total ?? 0n),
    matched: Number(counts?.matched ?? 0n),
    exceptions: kinds.reduce((total, row) => total + row._count._all, 0),
    exceptionsByKind,
  };
}

/** Runs steps 1–8 for one import in the caller's transaction (see the module comment). */
export async function matchImport(tx: Tx, orgId: string, importId: string, report: StepReporter): Promise<MatchSummary> {
  await report(1);
  const locked = await lockImport(tx, orgId, importId);
  const insurer = await tx.insurer.findFirst({ where: { id: locked.insurer_id, orgId }, select: { rulesVersion: true } });
  if (insurer === null) {
    throw new PermanentJobError("insurer_not_found");
  }
  const rules = await activeRules(tx, orgId, locked.insurer_id);
  if (insurer.rulesVersion !== locked.rules_version) {
    await recomputeKeys(tx, importId, rules);
  }
  await reset(tx, importId);
  await report(2);
  await matchExactKey(tx, importId, insurer.rulesVersion, rules);
  await report(3);
  await flagDuplicates(tx, importId, insurer.rulesVersion);
  await report(4);
  await checkExpectedAmounts(tx, importId, insurer.rulesVersion);
  await report(5);
  await checkClawbacks(tx, importId);
  await report(6);
  await suggestFromRules(tx, orgId, importId, locked.insurer_id, insurer.rulesVersion, rules);
  await suggestFromNames(tx, importId, insurer.rulesVersion);
  await report(7);
  await flagMissingPayments(tx, orgId, importId, locked.insurer_id, locked.period);
  await report(MATCH_STEPS);
  return finish(tx, importId, insurer.rulesVersion);
}
