-- =============================================================================
-- Cross-book visibility (ADR 0021; QA-03, QA-12, QA-30, QA-31, QA-41).
--
-- A manager may put advisor B on a policy of advisor A's client (policy form,
-- bulk assign, moving a client) and may assign a deadline of B's book to A.
-- Until now an advisor could read only rows whose advisor_id was theirs, so
-- B's screens met a policy whose client they could not read (every list that
-- shows the client's name failed), and A could not read the policy of the
-- deadline assigned to them.
--
-- The rule is now:
--   * a member reads a policy in their own book, or one with a deadline action
--     assigned to them;
--   * a member reads the client of every policy they can read.
-- Writes keep the strict own-book rule (the INSERT/UPDATE/DELETE policies are
-- unchanged): reading a colleague's client or policy never allows editing it.
--
-- Both sub-selects are uncorrelated, so Postgres evaluates each once per query
-- (a hashed SubPlan), and only for advisors: the manager arm is an InitPlan
-- constant that short-circuits the OR. The sub-select on policies runs under
-- policies' own RLS, which in turn reads deadline_actions under its RLS (the
-- assignee arm); neither of those policies refers back to clients, so there is
-- no recursion.
-- =============================================================================

DROP POLICY policies_select ON public.policies;
CREATE POLICY policies_select ON public.policies FOR SELECT TO kmen_user
  USING (org_id = (SELECT app.current_org_id())
         AND ((SELECT app.is_manager())
              OR advisor_id = (SELECT app.current_advisor_id())
              OR id IN (SELECT da.policy_id
                        FROM public.deadline_actions da
                        WHERE da.org_id = (SELECT app.current_org_id())
                          AND da.assignee_id = (SELECT app.current_user_id())
                          AND da.policy_id IS NOT NULL)));

DROP POLICY clients_select ON public.clients;
CREATE POLICY clients_select ON public.clients FOR SELECT TO kmen_user
  USING (org_id = (SELECT app.current_org_id())
         AND ((SELECT app.is_manager())
              OR advisor_id = (SELECT app.current_advisor_id())
              OR id IN (SELECT p.client_id
                        FROM public.policies p
                        WHERE p.org_id = (SELECT app.current_org_id()))));
