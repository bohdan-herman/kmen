-- Owner-issued password reset links (ADR 0017, threat model T-AUTH-08).
-- Kmen sends no e-mail, so an owner may create a single-use, 24-hour link for
-- a member — but only for a member whose every membership is in an
-- organisation that owner owns; otherwise one tenant's owner could take over
-- an account that also works in another tenant. The rule is enforced here,
-- in SECURITY DEFINER functions, not only in the application.

-- CreateTable
CREATE TABLE "password_reset_links" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "org_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "token_hash" CHAR(64) NOT NULL,
    "issued_by_id" UUID NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "used_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "password_reset_links_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "password_reset_links_token_hash_key" ON "password_reset_links"("token_hash");

-- CreateIndex
CREATE INDEX "password_reset_links_org_id_idx" ON "password_reset_links"("org_id");

-- CreateIndex
CREATE INDEX "password_reset_links_user_id_idx" ON "password_reset_links"("user_id");

-- AddForeignKey
ALTER TABLE "password_reset_links" ADD CONSTRAINT "password_reset_links_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "password_reset_links" ADD CONSTRAINT "password_reset_links_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Checks ----------------------------------------------------------------------
-- Only the SHA-256 of the token is stored; links live at most 24 hours.
ALTER TABLE public.password_reset_links ADD CONSTRAINT password_reset_links_token_hash_chk
  CHECK (token_hash ~ '^[0-9a-f]{64}$');
ALTER TABLE public.password_reset_links ADD CONSTRAINT password_reset_links_expiry_chk
  CHECK (expires_at > created_at AND expires_at <= created_at + interval '24 hours');
ALTER TABLE public.password_reset_links ADD CONSTRAINT password_reset_links_not_self_chk
  CHECK (user_id <> issued_by_id);
ALTER TABLE public.password_reset_links ADD CONSTRAINT password_reset_links_used_chk
  CHECK (used_at IS NULL OR used_at >= created_at);

-- RLS: owners see their organisation's links; nobody writes them directly ----
ALTER TABLE public.password_reset_links ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.password_reset_links TO kmen_user;
CREATE POLICY password_reset_links_owner ON public.password_reset_links FOR SELECT TO kmen_user
  USING (org_id = (SELECT app.current_org_id()) AND (SELECT app.is_owner()));

-- The rule ---------------------------------------------------------------------
-- p_issuer owns p_org; p_target is someone else, a member of p_org, and every
-- organisation p_target belongs to is owned by p_issuer. Neither is a demo
-- account and p_org is not the shared demo. Internal: no role may call it.
CREATE OR REPLACE FUNCTION app.password_reset_allowed(p_issuer uuid, p_org uuid, p_target uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = ''
AS $$
  SELECT p_target <> p_issuer
     AND EXISTS (SELECT 1 FROM public.memberships m
                 WHERE m.org_id = p_org AND m.user_id = p_issuer AND m.role = 'owner')
     AND EXISTS (SELECT 1 FROM public.memberships m WHERE m.org_id = p_org AND m.user_id = p_target)
     AND NOT EXISTS (
       SELECT 1 FROM public.memberships t
       WHERE t.user_id = p_target
         AND NOT EXISTS (SELECT 1 FROM public.memberships o
                         WHERE o.org_id = t.org_id AND o.user_id = p_issuer AND o.role = 'owner'))
     AND NOT EXISTS (SELECT 1 FROM public.organizations o WHERE o.id = p_org AND o.kind = 'demo')
     AND NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id IN (p_issuer, p_target) AND p.is_demo)
$$;

-- Issues a link for p_target in the caller's current organisation. The server
-- hashes the token; only the hash crosses into SQL. Earlier unused links for
-- the same person stop working. Raises a distinct message per refusal so the
-- owner sees why (src/server/errors.ts).
CREATE OR REPLACE FUNCTION app.issue_password_reset(p_target uuid, p_token_hash text)
  RETURNS TABLE (link_id uuid, link_expires_at timestamptz)
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = ''
AS $$
DECLARE
  v_user    uuid := app.current_user_id();
  v_org     uuid := app.current_org_id();
  v_id      uuid := uuidv7();
  v_expires timestamptz := now() + interval '24 hours';
BEGIN
  IF v_user IS NULL OR v_org IS NULL THEN
    RAISE EXCEPTION 'no user context' USING errcode = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.memberships m
                 WHERE m.org_id = v_org AND m.user_id = v_user AND m.role = 'owner') THEN
    RAISE EXCEPTION 'password reset: issuer is not an owner' USING errcode = '42501';
  END IF;
  IF p_target = v_user OR NOT EXISTS (SELECT 1 FROM public.memberships m
                                      WHERE m.org_id = v_org AND m.user_id = p_target) THEN
    RAISE EXCEPTION 'password reset: target not found' USING errcode = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.organizations o WHERE o.id = v_org AND o.kind = 'demo')
     OR EXISTS (SELECT 1 FROM public.profiles p WHERE p.id IN (v_user, p_target) AND p.is_demo) THEN
    RAISE EXCEPTION 'password reset: demo' USING errcode = '42501';
  END IF;
  IF NOT app.password_reset_allowed(v_user, v_org, p_target) THEN
    RAISE EXCEPTION 'password reset: target belongs to another organisation' USING errcode = '42501';
  END IF;

  DELETE FROM public.password_reset_links l WHERE l.user_id = p_target AND l.used_at IS NULL;

  INSERT INTO public.password_reset_links (id, org_id, user_id, token_hash, issued_by_id, expires_at, created_at)
  VALUES (v_id, v_org, p_target, p_token_hash, v_user, v_expires, now());

  INSERT INTO public.audit_events (id, org_id, actor_id, action, subject_type, subject_id, request_id, detail, created_at)
  VALUES (uuidv7(), v_org, v_user, 'member.password_reset_link', 'password_reset_link', v_id,
          nullif(current_setting('app.request_id', true), ''), jsonb_build_object('target', p_target), now());

  RETURN QUERY SELECT v_id, v_expires;
END
$$;

-- What the holder of a reset link may see: the account's e-mail, only while
-- the link is unused, unexpired and the rule still holds. Called by the login
-- role (the visitor is signed out), like app.invitation_preview().
CREATE OR REPLACE FUNCTION app.password_reset_preview(p_token_hash text) RETURNS TABLE (email text)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = ''
AS $$
  SELECT p.email
  FROM public.password_reset_links l
  JOIN public.profiles p ON p.id = l.user_id
  WHERE l.token_hash = p_token_hash
    AND l.used_at IS NULL
    AND l.expires_at > now()
    AND app.password_reset_allowed(l.issued_by_id, l.org_id, l.user_id)
$$;

-- Uses a link: sets the new password hash (computed by Better Auth's hasher
-- in the server), signs the person out everywhere and records it. The rule is
-- checked again — memberships may have changed since the link was issued. The
-- row lock makes a second, concurrent use of the same link fail.
CREATE OR REPLACE FUNCTION app.consume_password_reset(p_token_hash text, p_password_hash text, p_request_id text)
  RETURNS uuid
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = ''
AS $$
DECLARE
  v_link public.password_reset_links%ROWTYPE;
BEGIN
  SELECT * INTO v_link FROM public.password_reset_links l
  WHERE l.token_hash = p_token_hash
  FOR UPDATE;

  IF NOT FOUND OR v_link.used_at IS NOT NULL OR v_link.expires_at <= now()
     OR NOT app.password_reset_allowed(v_link.issued_by_id, v_link.org_id, v_link.user_id) THEN
    RAISE EXCEPTION 'password reset link invalid' USING errcode = '22023';
  END IF;
  IF p_password_hash IS NULL OR char_length(p_password_hash) < 32 THEN
    RAISE EXCEPTION 'password reset hash malformed' USING errcode = '22023';
  END IF;

  UPDATE auth.accounts SET password = p_password_hash, updated_at = now()
  WHERE user_id = v_link.user_id AND provider_id = 'credential';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'password reset link invalid' USING errcode = '22023';
  END IF;

  DELETE FROM auth.sessions WHERE user_id = v_link.user_id;
  UPDATE public.password_reset_links SET used_at = now() WHERE id = v_link.id;
  DELETE FROM public.password_reset_links l WHERE l.user_id = v_link.user_id AND l.used_at IS NULL;

  INSERT INTO public.audit_events (id, org_id, actor_id, action, subject_type, subject_id, request_id, detail, created_at)
  VALUES (uuidv7(), v_link.org_id, v_link.user_id, 'member.password_reset', 'password_reset_link', v_link.id,
          nullif(p_request_id, ''), jsonb_build_object('issued_by', v_link.issued_by_id), now());

  RETURN v_link.user_id;
END
$$;

REVOKE ALL ON FUNCTION app.password_reset_allowed(uuid, uuid, uuid), app.issue_password_reset(uuid, text),
  app.password_reset_preview(text), app.consume_password_reset(text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.issue_password_reset(uuid, text) TO kmen_user;
GRANT EXECUTE ON FUNCTION app.password_reset_preview(text), app.consume_password_reset(text, text, text) TO kmen_app;
