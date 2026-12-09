-- AlterTable
ALTER TABLE "job_runs" ADD COLUMN     "subject_id" UUID;

-- CreateIndex
CREATE INDEX "job_runs_org_id_subject_id_created_at_idx" ON "job_runs"("org_id", "subject_id", "created_at" DESC);

-- =============================================================================
-- M3 matching engine (ADR 0009, ADR 0010, docs/04 §2).
--
-- The commission arithmetic the set-based matching statements need, as SQL
-- twins of src/shared/commission.ts. Both sides are pure and are compared on
-- random inputs by tests/integration/commission-twins.test.ts; change one
-- only together with the other. Money is bigint haléře, rates are basis
-- points, rounding is half away from zero (numeric round() in Postgres).
-- All functions are IMMUTABLE and touch no table; kmen_user executes them
-- inside withUserTx.
-- =============================================================================

-- round(base × rate / 10 000), half away from zero.
CREATE OR REPLACE FUNCTION app.commission_minor(p_base bigint, p_rate_bp integer) RETURNS bigint
  LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
  SET search_path = ''
AS $$ SELECT pg_catalog.round(p_base::numeric * p_rate_bp / 10000)::bigint $$;

-- Amount checks accept max(1.00 CZK, 1 % of the expected amount).
CREATE OR REPLACE FUNCTION app.tolerance_minor(p_expected bigint) RETURNS bigint
  LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
  SET search_path = ''
AS $$ SELECT greatest(100::bigint, pg_catalog.round(pg_catalog.abs(p_expected)::numeric / 100)::bigint) $$;

-- Months since year 0: month_index(b) − month_index(a) counts calendar months.
CREATE OR REPLACE FUNCTION app.month_index(p_day date) RETURNS integer
  LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
  SET search_path = ''
AS $$ SELECT (pg_catalog.date_part('year', p_day)::integer * 12 + pg_catalog.date_part('month', p_day)::integer - 1) $$;

CREATE OR REPLACE FUNCTION app.instalments_per_year(p_frequency public.payment_frequency) RETURNS integer
  LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
  SET search_path = ''
AS $$
  SELECT CASE p_frequency
    WHEN 'monthly' THEN 12
    WHEN 'quarterly' THEN 4
    WHEN 'semiannual' THEN 2
    WHEN 'annual' THEN 1
    ELSE 0
  END
$$;

-- One instalment of one vehicle: round(annual premium / n / vehicles); the
-- whole premium for single-premium policies.
CREATE OR REPLACE FUNCTION app.instalment_minor(p_premium_annual bigint, p_frequency public.payment_frequency, p_vehicles integer) RETURNS bigint
  LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
  SET search_path = ''
AS $$
  SELECT CASE WHEN app.instalments_per_year(p_frequency) = 0 THEN p_premium_annual
              ELSE pg_catalog.round(p_premium_annual::numeric / (app.instalments_per_year(p_frequency) * greatest(p_vehicles, 1)))::bigint
         END
$$;

-- Started months in force from start to end (both inclusive): a policy that
-- runs 1 Jan – 31 May has 5, one that ends the day it starts has 1.
CREATE OR REPLACE FUNCTION app.started_months(p_start date, p_end date) RETURNS integer
  LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
  SET search_path = ''
AS $$
  SELECT app.month_index(p_end) - app.month_index(p_start)
         + CASE WHEN pg_catalog.date_part('day', p_end) >= pg_catalog.date_part('day', p_start) THEN 1 ELSE 0 END
$$;

-- First-year instalments that fell due while the policy was in force (the
-- first-year commission the insurer paid, per the book).
CREATE OR REPLACE FUNCTION app.first_year_instalments(p_start date, p_end date, p_frequency public.payment_frequency) RETURNS integer
  LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
  SET search_path = ''
AS $$
  SELECT CASE WHEN app.instalments_per_year(p_frequency) = 0 OR p_end < p_start THEN 0
              ELSE least(11, app.month_index(p_end) - app.month_index(p_start)) / (12 / app.instalments_per_year(p_frequency)) + 1
         END
$$;

-- linear(W): ended after m < W started months → round(paid × (W − m) / W) is returned.
CREATE OR REPLACE FUNCTION app.linear_clawback_minor(p_paid bigint, p_months integer, p_window integer) RETURNS bigint
  LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
  SET search_path = ''
AS $$
  SELECT CASE WHEN p_window > 0 AND p_months < p_window
              THEN pg_catalog.round(p_paid::numeric * (p_window - p_months) / p_window)::bigint
              ELSE 0::bigint
         END
$$;

-- CZ-ZDPZ-50: the intermediary keeps floor(acquisition × min(m, cap) / cap);
-- the rest is returned.
CREATE OR REPLACE FUNCTION app.zdpz_clawback_minor(p_acquisition bigint, p_months integer, p_cap integer) RETURNS bigint
  LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
  SET search_path = ''
AS $$
  SELECT CASE WHEN p_cap > 0 AND p_months < p_cap
              THEN p_acquisition - pg_catalog.floor(p_acquisition::numeric * greatest(p_months, 0) / p_cap)::bigint
              ELSE 0::bigint
         END
$$;

REVOKE ALL ON FUNCTION
  app.commission_minor(bigint, integer),
  app.tolerance_minor(bigint),
  app.month_index(date),
  app.instalments_per_year(public.payment_frequency),
  app.instalment_minor(bigint, public.payment_frequency, integer),
  app.started_months(date, date),
  app.first_year_instalments(date, date, public.payment_frequency),
  app.linear_clawback_minor(bigint, integer, integer),
  app.zdpz_clawback_minor(bigint, integer, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION
  app.commission_minor(bigint, integer),
  app.tolerance_minor(bigint),
  app.month_index(date),
  app.instalments_per_year(public.payment_frequency),
  app.instalment_minor(bigint, public.payment_frequency, integer),
  app.started_months(date, date),
  app.first_year_instalments(date, date, public.payment_frequency),
  app.linear_clawback_minor(bigint, integer, integer),
  app.zdpz_clawback_minor(bigint, integer, integer) TO kmen_user;

-- Normalisation rules keep a dense, unique order per insurer so "move up /
-- move down" is a swap of two positions (settings, M3.2).
ALTER TABLE public.normalization_rules
  ADD CONSTRAINT normalization_rules_position_chk CHECK (position BETWEEN 1 AND 1000);
ALTER TABLE public.normalization_rules
  ADD CONSTRAINT normalization_rules_arg_op_chk
  CHECK ((op IN ('ltrim_zeros', 'uppercase')) = (arg IS NULL));
