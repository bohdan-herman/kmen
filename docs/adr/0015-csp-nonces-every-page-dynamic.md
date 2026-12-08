# ADR 0015 — Content Security Policy with per-request nonces; every page renders dynamically

- Status: accepted (2026-12-08, M0) — supersedes the sentence "the landing,
  sign-in and legal pages are static" in [ADR 0002](0002-hosting-nextjs-on-workers-via-opennext.md)
- Date: 2026-12-08

## Context

The threat model requires a strict CSP with nonces and no `unsafe-inline`
scripts (T-AUTH-03, T-OUT-03). ADR 0002 planned static landing, sign-in and
legal pages.

Next.js applies a nonce only while rendering a request: it reads the nonce from
the request's `Content-Security-Policy` header (set by `proxy.ts`) and adds it to
its framework scripts, page bundles and inline bootstrap scripts. Its CSP guide
states that with nonces "all pages must be dynamically rendered"; a page
prerendered at build time has no request, so its inline scripts carry no nonce
and a nonce-based CSP blocks them
([Next.js CSP guide](https://nextjs.org/docs/app/guides/content-security-policy)).
The documented alternative for static pages, hash-based CSP through Subresource
Integrity, is experimental (Turbopack support since 16.2) and untested with
OpenNext.

## Considered options

1. **Nonce-based CSP; every page renders per request** — chosen.
2. Static marketing pages with `script-src 'unsafe-inline'` — rejected: the
   very XSS defence T-AUTH-03 asks for.
3. Experimental SRI hashes for static pages, nonces for the app — two CSP
   mechanisms, an experimental Next.js feature on a moving adapter.

## Decision

- `src/proxy.ts` creates a 128-bit nonce per request
  (`crypto.getRandomValues`) and sets the enforced policy on the request (for
  Next.js) and the response (`src/server/security/headers.ts`):
  `default-src 'self'; script-src 'self' 'nonce-…' 'strict-dynamic';
  style-src 'self' 'nonce-…'; img-src 'self' blob: data:; font-src 'self';
  connect-src 'self'; worker-src 'self'; manifest-src 'self'; frame-src 'none';
  object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none';
  upgrade-insecure-requests` (the last one over HTTPS only).
- `next dev` adds `'unsafe-eval'` and `style-src 'unsafe-inline'` (React's
  debugging and dev-server styles); production never does — asserted by e2e.
- The root layout awaits `connection()`, so no route is prerendered by accident.
- Build assets bypass the Worker (Workers Static Assets) and get their headers
  from `public/_headers`.
- Later additions extend the policy in one place: Turnstile (M1) loads through
  `strict-dynamic` from a nonced script and needs
  `frame-src https://challenges.cloudflare.com`; the parser worker (M2) is
  covered by `worker-src 'self'`.

## Consequences

Good: one CSP mechanism, enforced from the first commit; no inline-script
escape hatch anywhere.

Bad: the landing page is rendered by the Worker on each request instead of
being served as a static file — ~5 ms warm in local workerd (M0,
`docs/perf/baseline.md`); its real cost is measured on the preview (M0.7) and in
Lighthouse (M9.4). HTML cannot be cached at the edge, which ADR 0002 did not
plan for app routes anyway.
