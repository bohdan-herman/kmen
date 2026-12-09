# ADR 0017 — Owner-issued password reset links

- Status: accepted (2026-12-09, M1; invitation links added in M2) — amends [ADR 0004](0004-authorisation-rls-enforced-prisma.md)
  (writing definer functions) and [ADR 0006](0006-authentication-better-auth.md) (password reset)
- Date: 2026-12-09

## Context

Kmen sends no e-mail in the MVP, so Better Auth's reset flow (a token mailed
to the user) is disabled. Sign-in tells a member who forgot the password to
ask the organisation's owner for a reset link (04-screens §1, §11.1). An
owner who can reset a member's password can sign in as that member — in
every organisation the member belongs to, not only the owner's. Without a
limit, the owner of org A could take over a user who also owns org B
(security checklist observation M1-1).

## Decision

- **Who.** An owner may issue a link for another member only when **every**
  membership of that member is in an organisation the issuer owns. Demo
  accounts and the shared demo organisation are excluded. The rule lives in
  `app.password_reset_allowed()` and is checked by the database when the link
  is issued, when it is previewed and again when it is used (memberships can
  change within the link's lifetime). The application checks the role first
  only to answer early.
- **Link.** 32 random bytes (base64url), only the SHA-256 is stored
  (`password_reset_links.token_hash`), lifetime 24 hours (check constraint),
  single use under a row lock. Issuing a new link deletes the member's
  earlier unused ones.
- **Token in the fragment.** The URL is `/reset-password#<token>`. Browsers
  never send the fragment to a server, so the token cannot appear in Workers
  invocation logs (which record request URLs), in `onRequestError` output,
  or in a `Referer`. The page removes it from the address bar and history at
  once and sends it only in server-action bodies.
- **Use.** The server hashes the new password with Better Auth's own hasher
  (`better-auth/crypto`), then `app.consume_password_reset()` stores the hash
  in `auth.accounts`, deletes every session of the member, marks the link
  used and writes `member.password_reset` to the audit log — one
  transaction. Issuing writes `member.password_reset_link`.
- **Abuse limits.** Issuing: the Rate Limiting binding per owner
  (`reset-issue:<user id>`). Previewing and using: the per-IP `auth:<ip>`
  bucket shared with sign-in and sign-up. The link is checked before any
  scrypt work. No Turnstile: a 256-bit token is not guessable, and the page
  stays inside the 160 KiB entry-page budget without a third-party frame.
- **No enumeration.** Unknown, used, expired, replaced and no-longer-allowed
  links read the same (*„Tento odkaz pro obnovení hesla neplatí…“*). A valid
  link shows the account's e-mail — the holder of the link is the person it
  was made for.
- **Definer functions.** ADR 0004 allowed exactly two writing SECURITY DEFINER
  functions. This adds two more, both with `search_path = ''`, no PUBLIC
  execute, and each granted to one role: `app.issue_password_reset()`
  (`kmen_user`, scoped by `app.current_user_id()` / `app.current_org_id()`)
  and `app.consume_password_reset()` (`kmen_app`, scoped by the token hash).
  `app.password_reset_preview()` is read-only (`kmen_app`), and
  `app.password_reset_allowed()` is internal (no grant). `kmen_user` may only
  read its organisation's links as an owner; nobody writes the table
  directly.

## Consequences

Good: a forgotten password no longer strands a member, without e-mail; an
owner cannot reach into another tenant; a leaked link stops working on use,
after 24 hours, when replaced, or when the member joins someone else's
organisation; tokens never reach logs.

Bad: a sole owner who forgets the password, or a member of organisations
with different owners, has no self-service way back until e-mail exists —
they need a co-owner who owns all their organisations. The reset page needs
JavaScript (the token is read from the fragment), like the other credential
forms (ADR 0016).

## Invitation links (added 2026-12-09, M2)

Invitation links used to carry their token in the path (`/invite/<token>`),
so a pending invitation could appear in Workers invocation logs (security
checklist M1-4). They now follow the same pattern as reset links:

- The URL is `/invite#<token>`. The page renders the same for everyone; a
  client component reads the fragment once, removes it from the address bar
  and history (`history.replaceState`) and asks a server action
  (`previewInvitationAction`, per-IP `auth:<ip>` budget) what the link says.
- Signing in or signing up on the way must not put the token in a URL:
  `next` is the bare `/invite`, and the token waits in the tab's
  `sessionStorage` (`kmen.invitation`), cleared when the link turns out dead
  or is accepted. Without storage the visitor opens the link again after
  signing in.
- Accepting posts the token in the server-action body, as before.
- Nothing was deployed with the old path, so `/invite/<token>` is not
  redirected; it is simply a 404.
