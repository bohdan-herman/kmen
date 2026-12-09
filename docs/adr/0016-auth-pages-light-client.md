# ADR 0016 — Auth pages: native controls, plain links and fetch to Better Auth

- Status: accepted (2026-12-08, M1) — narrows [ADR 0014](0014-data-grid-and-ui-primitives.md)
  for the sign-in, sign-up and invitation pages only
- Date: 2026-12-08

## Context

The landing and sign-in pages share a **160 KiB gzip** first-load JavaScript
ceiling: the framework floor of Next.js 16.5 + React 19.3 (≈ 133 KiB) plus at
most 27 KiB of our own code (architecture §11.1, decided 2026-12-08). The
landing alone measures 152.1 KiB after M1.

ADR 0014 makes React Aria Components the primitives everywhere. On the auth
pages, React Aria's text fields and buttons, zod on the client, Better Auth's
client SDK, `next/link` (with its prefetching) and the lucide-react runtime
would each push sign-in over the ceiling; measured during M1: 165–169 KiB
before the changes below.

Better Auth's rate limiter and its Turnstile (captcha) plugin run only on its
HTTP endpoints, not on `auth.api.*` calls from server code
(`onRequest` hooks), so the browser must call `/api/auth/*` itself.

## Decision

On `/sign-in`, `/sign-up` and `/invite/[token]`:

- **Native form controls** styled with the design tokens (the same class
  builders as the React Aria controls, `src/shared/ui/styles.ts`); every
  designed state of 04-screens §1 is built.
- **Plain `fetch`** to Better Auth's endpoints (`src/features/account/components/auth-client.ts`);
  no Better Auth client SDK, no zod in the browser (the server validates).
- **Plain `<a>` links** between the auth pages; no client-side navigation.
- **Inline SVG** copies of the four Lucide icons used there
  (`src/shared/ui/inline-icons.tsx`).
- Credential forms are `method="post"`, keep the submit disabled until
  hydration and read their values from `FormData`: a submit before hydration
  otherwise did a native GET with the password in the URL, and hydration of
  controlled inputs wiped text typed before it.

React Aria stays the primitive set for the app (`/app/**`, budget 190 KB).
Two consequences of the nonce-based CSP (ADR 0015) for React Aria, applied
there: the root layout renders `<meta property="csp-nonce">` for the styles
React Aria injects, and `Select` renders only after hydration because its
hidden native `<select>` carries an inline `style` attribute that the CSP
blocks in server HTML.

## Consequences

Good: sign-in measures 158.8 KiB, inside the ceiling; the forms work and stay
safe with slow or failing JavaScript; Turnstile and the database rate limits
apply because the browser goes through Better Auth's router.

Bad: two styling paths for text fields (native on auth pages, React Aria in
the app) that must stay visually identical — both use the same class
builders. The headroom on sign-in was small (1.2 KiB), so the lever below
was applied.

## Update: copy as props

next-intl's client runtime is gone from the entry pages. Server pages render
each client component's copy into a typed `copy` prop
(`src/features/*/server/copy.ts`, built with `createTranslator`); runtime
values stay as `{name}` placeholders filled by `fill()`, and plural copy is
rendered once per possible count (`src/shared/i18n/copy.ts`). Neither the
root nor the `(auth)` layout renders `NextIntlClientProvider`; the root error
page takes its copy from `ERROR_COPY` and the locale from a small context
(`src/i18n/locale-context.tsx`). The app area keeps its own provider.
