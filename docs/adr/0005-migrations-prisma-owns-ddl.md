# ADR 0005 — Migrations: Prisma Migrate owns DDL; RLS, roles and triggers are hand-written SQL in the same migrations

- Status: accepted
- Date: 2026-12-08

## Context

The schema has two kinds of objects: tables, columns, indexes and enums (Prisma
models them) and roles, grants, RLS policies, `SECURITY DEFINER` functions,
triggers, check constraints and extensions (Prisma does not). Both must evolve
together and be reproducible on a stock `postgres:18` container in CI and on
Neon.

Facts verified on 2026-12-08: Prisma 7 puts the datasource URL in
`prisma.config.ts` (`datasource.url`, `shadowDatabaseUrl`, `migrations.path`,
`migrations.seed`); seeding no longer runs after `migrate dev`/`reset`;
hand-written SQL is added with `prisma migrate dev --create-only`
([config reference](https://www.prisma.io/docs/orm/reference/prisma-config-reference),
[extensions how-to](https://www.prisma.io/docs/orm/v7/prisma-schema/postgresql-extensions)).
`multiSchema` is GA; partial indexes need the `partialIndexes` preview feature
(7.4+); `postgresqlExtensions` is still preview
([preview features](https://www.prisma.io/docs/orm/v7/reference/preview-features/client-preview-features),
[indexes](https://www.prisma.io/docs/orm/v7/prisma-schema/data-model/indexes)).

## Considered options

1. **Prisma Migrate owns all DDL; non-Prisma objects are appended as SQL to the
   same migration files** — chosen.
2. Separate SQL migration tool (dbmate, Atlas) for policies — two sources of
   truth, ordering problems.
3. `db push` + a policies script — not reproducible; rejected.

## Decision

- `prisma/schema.prisma` is the source of truth for tables, enums, relations and
  indexes, including **partial indexes** (`partialIndexes` preview) and **GIN
  trigram indexes** (`type: Gin`, `ops: raw("gin_trgm_ops")`) so Prisma never
  generates `DROP INDEX` for them.
- Each migration is created with `--create-only`, reviewed, and extended with
  SQL from `db/rls.sql` (roles, grants, `enable row level security`, policies,
  helper functions, triggers, check constraints). `db/rls.sql` is the
  architect's draft; after M1 the migrations are the truth and the draft is
  deleted.
- Extensions (`pg_trgm`, `pgcrypto` if needed) are created by hand-written SQL;
  `postgresqlExtensions` stays off.
- Role creation is idempotent (`DO $$ … IF NOT EXISTS …`) and **without
  passwords**; the login password for `kmen_app` is set once per environment by
  the user (manual task) and stored only in the Hyperdrive config.
- **Who runs what:**
  - local: `npx prisma@7 migrate dev` against Docker Postgres (superuser);
  - CI: `migrate deploy` into a fresh `postgres:18` service, then pgTAP / Vitest
    integration tests;
  - preview/production: `migrate deploy` from the deploy workflow with the Neon
    owner's **direct** URL (`DATABASE_URL_OWNER`, a GitHub secret). Never from a
    Worker, never through Hyperdrive.
- Every migration is **expand → migrate → contract** for anything destructive;
  a migration that drops a column ships only after the code that stopped using
  it.
- CI check: after `migrate deploy`, `prisma migrate diff --from-migrations …
  --to-schema-datamodel …` must be empty (no drift), and a SQL check asserts
  that **every table in `public` has RLS enabled and at least one policy**.

## Consequences

Good: one ordered history; RLS ships atomically with the table it protects; the
"RLS on every table" invariant is machine-checked.

Bad: hand-written SQL is not type-checked by Prisma — covered by pgTAP-style
tests and the isolation suite; preview feature `partialIndexes` may change.

## Fallback

If `partialIndexes` misbehaves, the partial indexes move to SQL and the
corresponding `@@index` lines are removed; a CI step greps the next generated
migration for unexpected `DROP INDEX`.
