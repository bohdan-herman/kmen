import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import type * as EnvModule from "@/server/env";
import { parseServerEnv } from "@/server/env";

import { FakeQueue, MemoryBucket } from "../support/bindings";
import { appDatabaseUrl, createAppDb, createOwnerDb } from "../support/db";

/*
 * getRequestContext() / getMembership() / requireMembership() with a real
 * Better Auth session in Postgres. Next's request APIs are replaced by the
 * request headers of each case.
 */

const ORIGIN = "http://localhost:3000";
const request = vi.hoisted(() => ({ headers: new Headers() }));
const navigation = vi.hoisted(() => ({
  notFound: vi.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
  redirect: vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT ${url}`);
  }),
}));

vi.mock("next/headers", () => ({ headers: () => Promise.resolve(request.headers) }));
vi.mock("next/navigation", () => navigation);
vi.mock("@/server/env", async (importOriginal) => {
  const original = await importOriginal<typeof EnvModule>();
  const env = original.parseServerEnv({
    APP_ENV: "local",
    APP_URL: "http://localhost:3000",
    HYPERDRIVE: { connectionString: "postgres://unused@localhost/unused" },
    BETTER_AUTH_SECRET: "test-secret-".repeat(4),
    TURNSTILE_SITE_KEY: "1x00000000000000000000BB",
    TURNSTILE_SECRET_KEY: "1x0000000000000000000000000000000AA",
    RL_AUTH: { limit: () => Promise.resolve({ success: true }) },
    RL_INGEST: { limit: () => Promise.resolve({ success: true }) },
    STATEMENTS: { put: vi.fn(), get: vi.fn(), head: vi.fn(), delete: vi.fn(), list: vi.fn() },
    JOBS: { send: vi.fn(), sendBatch: vi.fn() },
  });
  return { ...original, getServerEnv: () => env };
});
const db = vi.hoisted((): { current: unknown } => ({ current: undefined }));
vi.mock("@/server/db/client", () => ({ getDb: () => db.current }));

let appDb: ReturnType<typeof createAppDb>;
const owner = createOwnerDb();
let cookie = "";
let userId = "";
let orgId = "";
let foreignOrg = "";
const email = `context-${randomUUID()}@example.com`;

const context = await import("@/server/auth/context");
const { createAuth } = await import("@/server/auth/better-auth");

function envForTests() {
  return parseServerEnv({
    APP_ENV: "local",
    APP_URL: ORIGIN,
    HYPERDRIVE: { connectionString: appDatabaseUrl() },
    BETTER_AUTH_SECRET: "test-secret-".repeat(4),
    TURNSTILE_SITE_KEY: "x",
    TURNSTILE_SECRET_KEY: "x",
    RL_AUTH: { limit: () => Promise.resolve({ success: true }) },
    RL_INGEST: { limit: () => Promise.resolve({ success: true }) },
    STATEMENTS: new MemoryBucket().asBinding(),
    JOBS: new FakeQueue().asBinding(),
  });
}

beforeAll(async () => {
  appDb = createAppDb();
  db.current = appDb;
  const auth = createAuth(appDb, envForTests());
  const response = await auth.api.signUpEmail({ body: { name: "Kontext", email, password: "kůň skáče přes 3 ploty" }, asResponse: true });
  cookie = response.headers.getSetCookie().find((value) => value.includes("session_token="))?.split(";")[0] ?? "";
  userId = (await owner.user.findUniqueOrThrow({ where: { email } })).id;
  orgId = (await owner.organization.create({ data: { name: "Kontext s.r.o.", createdById: userId } })).id;
  await owner.membership.create({ data: { orgId, userId, role: "manager" } });
  foreignOrg = (await owner.organization.create({ data: { name: "Cizí", createdById: userId } })).id;
});

afterAll(async () => {
  await owner.organization.deleteMany({ where: { id: { in: [orgId, foreignOrg] } } });
  await owner.user.deleteMany({ where: { email } });
  await Promise.all([owner.$disconnect(), appDb.$disconnect()]);
});

function as(withCookie: boolean): void {
  request.headers = new Headers(withCookie ? { cookie, "cf-ray": "ray-1" } : {});
}

describe("request context", () => {
  it("is null without a session and the verified user with one", async () => {
    as(false);
    expect(await context.getRequestContext()).toBeNull();
    as(true);
    expect(await context.getRequestContext()).toEqual({ userId, email, requestId: "ray-1" });
  });

  it("refuses and deletes a session older than 30 days even though it was used and refreshed (SEC-10)", async () => {
    const auth = createAuth(appDb, envForTests());
    const response = await auth.api.signInEmail({ body: { email, password: "kůň skáče přes 3 ploty" }, asResponse: true });
    const second = response.headers.getSetCookie().find((value) => value.includes("session_token="))?.split(";")[0] ?? "";
    const token = decodeURIComponent(second.split("=")[1] ?? "").split(".")[0] ?? "";
    const row = await owner.session.findFirstOrThrow({ where: { token } });
    request.headers = new Headers({ cookie: second });
    expect(await context.getRequestContext()).toMatchObject({ userId });

    // Signed in 31 days ago, refreshed yesterday: still idle-valid, but past the absolute lifetime.
    await owner.session.update({ where: { id: row.id }, data: { createdAt: new Date(Date.now() - 31 * 86_400_000), expiresAt: new Date(Date.now() + 6 * 86_400_000) } });
    expect(await context.getRequestContext()).toBeNull();
    expect(await owner.session.count({ where: { id: row.id } })).toBe(0);
  });

  it("requireUser sends a visitor without a session to sign-in, coming back afterwards", async () => {
    as(false);
    await expect(context.requireUser("/app/x/settings")).rejects.toThrow("NEXT_REDIRECT /sign-in?next=%2Fapp%2Fx%2Fsettings");
  });

  it("reads the membership through RLS", async () => {
    as(true);
    expect(await context.getMembership(orgId)).toMatchObject({ userId, orgId, orgName: "Kontext s.r.o.", orgKind: "standard", role: "manager", advisorId: null });
    expect(context.hasRole({ role: "manager" }, "owner", "manager")).toBe(true);
    expect(context.hasRole({ role: "advisor" }, "owner", "manager")).toBe(false);
  });

  it("returns the canonical organisation id whatever the caller's spelling (SEC-05)", async () => {
    as(true);
    expect((await context.getMembership(orgId.toUpperCase()))?.orgId).toBe(orgId);
  });

  it("answers 404 alike for a malformed id, a foreign organisation and no session", async () => {
    as(true);
    expect(await context.getMembership("not-a-uuid")).toBeNull();
    expect(await context.getMembership(foreignOrg)).toBeNull();
    await expect(context.requireMembership(foreignOrg, "/app")).rejects.toThrow("NEXT_NOT_FOUND");
    as(false);
    expect(await context.getMembership(orgId)).toBeNull();
    await expect(context.requireMembership(orgId, `/app/${orgId}`)).rejects.toThrow("NEXT_REDIRECT /sign-in");
  });

  it("returns the member for requireMembership", async () => {
    as(true);
    expect(await context.requireMembership(orgId, `/app/${orgId}`)).toMatchObject({ orgId, role: "manager" });
  });
});
