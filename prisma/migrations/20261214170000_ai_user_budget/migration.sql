-- =============================================================================
-- A daily AI cap per user, across organisations (security review M9, SEC-06).
--
-- The cap of 30 suggestions per organisation per day did not bound one user,
-- who could create organisations and drain the global monthly budget for
-- every tenant. The count crosses organisations, which RLS on ai_usage does
-- not allow, so it is one number for the current user only, like the global
-- spend function.
-- =============================================================================

CREATE OR REPLACE FUNCTION app.ai_calls_today_by_current_user(p_feature text) RETURNS bigint
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = ''
AS $$
  SELECT count(*)::bigint
  FROM public.ai_usage u
  WHERE u.user_id = app.current_user_id()
    AND u.feature = p_feature
    AND u.created_at >= (date_trunc('day', now() AT TIME ZONE 'Europe/Prague') AT TIME ZONE 'Europe/Prague')
$$;
REVOKE ALL ON FUNCTION app.ai_calls_today_by_current_user(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.ai_calls_today_by_current_user(text) TO kmen_user;

CREATE INDEX "ai_usage_user_id_created_at_idx" ON "ai_usage"("user_id", "created_at");
