import { readdirSync } from "node:fs";
import path from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { PrismaClient } from "@/server/db/generated/client";

import { createOwnerDb } from "../support/db";

/**
 * Catalog invariants that must hold after `prisma migrate deploy` (ADR 0004,
 * ADR 0005, db/rls.sql §11). Each query lists violations; the expectation is
 * an empty list. A new table, role or function that breaks the security model
 * fails CI here, before any feature test runs.
 */

const MIGRATIONS_TABLE = "_prisma_migrations";

let owner: PrismaClient;

beforeAll(() => {
  owner = createOwnerDb();
});

afterAll(async () => {
  await owner.$disconnect();
});

describe("row-level security", () => {
  it("is enabled on every table in public and auth", async () => {
    const violations = await owner.$queryRaw<{ table: string }[]>`
      SELECT n.nspname || '.' || c.relname AS table
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname IN ('public', 'auth') AND c.relkind IN ('r', 'p')
        AND c.relname <> ${MIGRATIONS_TABLE}
        AND NOT c.relrowsecurity`;
    expect(violations).toEqual([]);
  });

  it("has at least one policy on every table in public and auth", async () => {
    const violations = await owner.$queryRaw<{ table: string }[]>`
      SELECT n.nspname || '.' || c.relname AS table
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname IN ('public', 'auth') AND c.relkind IN ('r', 'p')
        AND c.relname <> ${MIGRATIONS_TABLE}
        AND NOT EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = c.oid)`;
    expect(violations).toEqual([]);
  });

  it("has no policy that applies to PUBLIC", async () => {
    const violations = await owner.$queryRaw<{ policy: string }[]>`
      SELECT p.polname AS policy
      FROM pg_policy p
      WHERE 0 = ANY (p.polroles)`;
    expect(violations).toEqual([]);
  });
});

describe("table privileges", () => {
  it("gives kmen_app nothing in public (it must enter kmen_user first)", async () => {
    const violations = await owner.$queryRaw<{ table: string; privilege: string }[]>`
      SELECT table_name AS table, privilege_type AS privilege
      FROM information_schema.role_table_grants
      WHERE grantee = 'kmen_app' AND table_schema = 'public'`;
    expect(violations).toEqual([]);
  });

  it("gives kmen_user nothing in auth (only the auth service reads credentials)", async () => {
    const violations = await owner.$queryRaw<{ table: string; privilege: string }[]>`
      SELECT table_name AS table, privilege_type AS privilege
      FROM information_schema.role_table_grants
      WHERE grantee = 'kmen_user' AND table_schema = 'auth'`;
    expect(violations).toEqual([]);
  });

  it("gives PUBLIC nothing in public or auth", async () => {
    const violations = await owner.$queryRaw<{ table: string; privilege: string }[]>`
      SELECT table_schema || '.' || table_name AS table, privilege_type AS privilege
      FROM information_schema.role_table_grants
      WHERE grantee = 'PUBLIC' AND table_schema IN ('public', 'auth')`;
    expect(violations).toEqual([]);
  });

  it("gives no runtime role access to the migrations table", async () => {
    const violations = await owner.$queryRaw<{ grantee: string }[]>`
      SELECT grantee
      FROM information_schema.role_table_grants
      WHERE table_schema = 'public' AND table_name = ${MIGRATIONS_TABLE}
        AND grantee IN ('kmen_app', 'kmen_user', 'PUBLIC')`;
    expect(violations).toEqual([]);
  });

  it("grants kmen_user at least one privilege on every domain table", async () => {
    const violations = await owner.$queryRaw<{ table: string }[]>`
      SELECT c.relname AS table
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND c.relname <> ${MIGRATIONS_TABLE}
        AND NOT has_table_privilege('kmen_user', c.oid, 'SELECT, INSERT, UPDATE, DELETE')`;
    expect(violations).toEqual([]);
  });
});

describe("roles", () => {
  it("never lets a runtime role bypass RLS or administer the cluster", async () => {
    const violations = await owner.$queryRaw<{ role: string }[]>`
      SELECT rolname AS role
      FROM pg_roles
      WHERE rolname IN ('kmen_app', 'kmen_user')
        AND (rolbypassrls OR rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication)`;
    expect(violations).toEqual([]);
  });

  it("lets only kmen_app log in", async () => {
    const roles = await owner.$queryRaw<{ role: string; canLogin: boolean }[]>`
      SELECT rolname AS role, rolcanlogin AS "canLogin"
      FROM pg_roles WHERE rolname IN ('kmen_app', 'kmen_user') ORDER BY rolname`;
    expect(roles).toEqual([
      { role: "kmen_app", canLogin: true },
      { role: "kmen_user", canLogin: false },
    ]);
  });

  it("makes kmen_app a member of kmen_user only, without inheriting its privileges", async () => {
    const memberships = await owner.$queryRaw<{ role: string; inherit: boolean; canSet: boolean }[]>`
      SELECT r.rolname AS role, m.inherit_option AS inherit, m.set_option AS "canSet"
      FROM pg_auth_members m
      JOIN pg_roles r ON r.oid = m.roleid
      JOIN pg_roles u ON u.oid = m.member
      WHERE u.rolname = 'kmen_app'`;
    expect(memberships).toEqual([{ role: "kmen_user", inherit: false, canSet: true }]);
  });

  it("sets the timeouts on the login role", async () => {
    const [row] = await owner.$queryRaw<{ settings: string[] }[]>`
      SELECT s.setconfig AS settings
      FROM pg_db_role_setting s JOIN pg_roles r ON r.oid = s.setrole
      WHERE r.rolname = 'kmen_app' AND s.setdatabase = 0`;
    expect(row?.settings.toSorted()).toEqual([
      "idle_in_transaction_session_timeout=15s",
      "lock_timeout=3s",
      "statement_timeout=5s",
    ]);
  });
});

describe("functions in schema app", () => {
  it("pin search_path when they are SECURITY DEFINER", async () => {
    const violations = await owner.$queryRaw<{ fn: string }[]>`
      SELECT p.proname AS fn
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'app' AND p.prosecdef
        AND NOT EXISTS (SELECT 1 FROM unnest(coalesce(p.proconfig, '{}')) c WHERE c LIKE 'search_path=%')`;
    expect(violations).toEqual([]);
  });

  it("are not executable by PUBLIC", async () => {
    const violations = await owner.$queryRaw<{ fn: string }[]>`
      SELECT p.proname AS fn
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'app'
        AND EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                    WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE')`;
    expect(violations).toEqual([]);
  });
});

describe("triggers", () => {
  it("maintain updated_at on every domain table that has the column", async () => {
    const violations = await owner.$queryRaw<{ table: string }[]>`
      SELECT c.table_name AS table
      FROM information_schema.columns c
      WHERE c.table_schema = 'public' AND c.column_name = 'updated_at'
        AND NOT EXISTS (
          SELECT 1 FROM pg_trigger t
          JOIN pg_class rel ON rel.oid = t.tgrelid
          JOIN pg_namespace ns ON ns.oid = rel.relnamespace
          JOIN pg_proc f ON f.oid = t.tgfoid
          WHERE ns.nspname = 'public' AND rel.relname = c.table_name
            AND f.proname = 'tg_set_updated_at' AND NOT t.tgisinternal)`;
    expect(violations).toEqual([]);
  });
});

describe("tenant-isolation suite", () => {
  it("has a spec for every domain table (tests/isolation/<table>.test.ts)", async () => {
    const tables = await owner.$queryRaw<{ table: string }[]>`
      SELECT c.relname AS table
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND c.relname <> ${MIGRATIONS_TABLE}
      ORDER BY c.relname`;
    const specs = readdirSync(path.join(import.meta.dirname, "../isolation"))
      .filter((file) => file.endsWith(".test.ts"))
      .map((file) => file.replace(/\.test\.ts$/, ""));
    expect(tables.map((row) => row.table).filter((table) => !specs.includes(table))).toEqual([]);
  });
});
