-- =============================================================================
-- Writes that grant reads stay inside the writer's book (security re-check
-- SEC-22, QA-43; ADR 0021).
--
-- ADR 0021 derives read access from rows: an advisor reads the client of any
-- policy they can read, and the policy of a deadline action assigned to them.
-- The write policies pinned only advisor_id, so in SQL — without the data
-- layer's checks — an advisor could
--   * file a policy in their own book for a colleague's client and then read
--     that client, or
--   * insert a deadline action on a colleague's policy, assigned to
--     themselves, and then read that policy and its client.
-- Now, for anyone but a manager acting as kmen_user:
--   * a policy's client must be in the writer's book when the policy is
--     inserted or its client changes (a trigger: policies cannot see OLD, and
--     an advisor may keep editing their own policy of a colleague's client);
--   * a deadline action is inserted only for a policy in the writer's book
--     and unassigned (assigning is a manager's decision; the data layer
--     answers FORBIDDEN to an advisor already).
-- =============================================================================

CREATE OR REPLACE FUNCTION app.tg_policy_client_in_book() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = ''
AS $$
BEGIN
  IF current_user <> 'kmen_user' OR (SELECT app.is_manager()) THEN
    RETURN new;
  END IF;
  IF TG_OP = 'UPDATE' AND new.client_id IS NOT DISTINCT FROM old.client_id THEN
    RETURN new;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.clients c
                 WHERE c.id = new.client_id AND c.org_id = new.org_id
                   AND c.advisor_id = (SELECT app.current_advisor_id())) THEN
    RAISE EXCEPTION 'only a manager may file a policy for another advisor''s client' USING errcode = '42501';
  END IF;
  RETURN new;
END
$$;

CREATE TRIGGER policies_client_in_book BEFORE INSERT OR UPDATE OF client_id ON public.policies
  FOR EACH ROW EXECUTE FUNCTION app.tg_policy_client_in_book();

-- Definer: reading policies under RLS from a deadline_actions policy would
-- recurse (policies_select reads deadline_actions). Reads only the caller's
-- own organisation and advisor from the RLS context.
CREATE OR REPLACE FUNCTION app.policy_in_current_book(p_policy_id uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = ''
AS $$
  SELECT EXISTS (SELECT 1 FROM public.policies p
                 WHERE p.id = p_policy_id
                   AND p.org_id = app.current_org_id()
                   AND p.advisor_id = app.current_advisor_id())
$$;
REVOKE ALL ON FUNCTION app.policy_in_current_book(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.policy_in_current_book(uuid) TO kmen_user;

DROP POLICY deadline_actions_insert ON public.deadline_actions;
CREATE POLICY deadline_actions_insert ON public.deadline_actions FOR INSERT TO kmen_user
  WITH CHECK (org_id = (SELECT app.current_org_id())
              AND ((SELECT app.is_manager())
                   OR (advisor_id = (SELECT app.current_advisor_id())
                       AND assignee_id IS NULL
                       AND app.policy_in_current_book(policy_id))));
