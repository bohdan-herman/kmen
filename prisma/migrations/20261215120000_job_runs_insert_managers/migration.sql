-- =============================================================================
-- Job runs are created by managers only (security re-check, SEC-08 follow-up).
--
-- Every job the application records is started by an owner or a manager
-- (import matching, re-matching after a rule change, the sandbox seed and its
-- stages, organisation deletion, the demo reset). The INSERT policy let any
-- member write a job run in SQL with any type and subject; the UPDATE side
-- is already guarded by the owning-columns trigger (20261214160000).
-- =============================================================================

DROP POLICY job_runs_insert ON public.job_runs;
CREATE POLICY job_runs_insert ON public.job_runs FOR INSERT TO kmen_user
  WITH CHECK (org_id = (SELECT app.current_org_id()) AND (SELECT app.is_manager())
              AND actor_user_id = (SELECT app.current_user_id()));
