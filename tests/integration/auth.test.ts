import { randomUUID } from "node:crypto";

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { type Auth, createAuth, withoutDemoClient } from "@/server/auth/better-auth";
import { accountLimit } from "@/server/auth/account-limit";
import { handleAuthRequest } from "@/server/auth/handler";
import type { PrismaClient } from "@/server/db/generated/client";
import { parseServerEnv } from "@/server/env";

import { FakeQueue, MemoryBucket } from "../support/bindings";
import { appDatabaseUrl, createAppDb, createOwnerDb } from "../support/db";

/**
 * The real Better Auth configuration (ADR 0006) against Postgres as
 * `kmen_app`, driven through its HTTP handler the way the browser does. Only
 * Cloudflare's siteverify is stubbed; everything else — hashing, sessions,
 * rate limits, origin checks, hooks — runs for real.
 */

const ORIGIN = "http://localhost:3000";
const SITEVERIFY = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

function envFor(appUrl: string) {
  return parseServerEnv({
    APP_ENV: "local",
    APP_URL: appUrl,
    HYPERDRIVE: { connectionString: appDatabaseUrl() },
    BETTER_AUTH_SECRET: "test-secret-".repeat(4),
    TURNSTILE_SITE_KEY: "1x00000000000000000000BB",
    TURNSTILE_SECRET_KEY: "1x0000000000000000000000000000000AA",
    RL_AUTH: { limit: () => Promise.resolve({ success: true }) },
    RL_INGEST: { limit: () => Promise.resolve({ success: true }) },
    STATEMENTS: new MemoryBucket().asBinding(),
    JOBS: new FakeQueue().asBinding(),
  });
}

const allowAll: RateLimit = { limit: () => Promise.resolve({ success: true }) };

let owner: PrismaClient;
let app: PrismaClient;
let auth: Auth;
const emails: string[] = [];

beforeAll(() => {
  owner = createOwnerDb();
  app = createAppDb();
  auth = createAuth(app, envFor(ORIGIN));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

afterAll(async () => {
  await owner.user.deleteMany({ where: { email: { in: emails } } });
  await owner.rateLimit.deleteMany({ where: { OR: [{ key: { contains: "198.51.100." } }, { key: { startsWith: "signin-account:" } }] } });
  await Promise.all([owner.$disconnect(), app.$disconnect()]);
});

/** A fresh documentation-range IP per call, so Better Auth's per-IP limits stay out of the way. */
let ipCounter = 0;
function nextIp(): string {
  ipCounter += 1;
  return `198.51.100.${String(ipCounter)}`;
}

/** Lets siteverify answer like Cloudflare does for the test secret key. */
function stubSiteverify(success: boolean): void {
  const realFetch = globalThis.fetch;
  vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url.startsWith(SITEVERIFY)) {
      return Promise.resolve(Response.json({ success, "error-codes": success ? [] : ["invalid-input-response"] }));
    }
    return realFetch(input, init);
  });
}

interface Call {
  body?: Record<string, unknown>;
  cookie?: string;
  ip?: string;
  origin?: string | null;
  captcha?: string;
  method?: "GET" | "POST";
}

async function call(target: Auth, path: string, { body, cookie, ip, origin = ORIGIN, captcha, method = "POST" }: Call = {}) {
  const headers = new Headers({ "cf-connecting-ip": ip ?? nextIp() });
  if (body !== undefined) {
    headers.set("content-type", "application/json");
  }
  if (origin !== null) {
    headers.set("origin", origin);
  }
  if (cookie !== undefined) {
    headers.set("cookie", cookie);
  }
  if (captcha !== undefined) {
    headers.set("x-captcha-response", captcha);
  }
  const request = new Request(`${ORIGIN}/api/auth${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const response = await handleAuthRequest(request, { auth: target, rateLimit: allowAll, accountLimit: accountLimit(app), appUrl: ORIGIN });
  const text = await response.text();
  const json = response.headers.get("content-type")?.includes("json") === true && text !== "" ? (JSON.parse(text) as unknown) : null;
  return { status: response.status, json: json as Record<string, unknown> | null, headers: response.headers };
}

function sessionCookie(headers: Headers): string {
  const cookie = headers.getSetCookie().find((value) => value.includes("session_token="));
  if (cookie === undefined) {
    throw new Error("no session cookie");
  }
  return cookie.split(";")[0] ?? "";
}

async function signUp(password = "kůň skáče přes 3 ploty") {
  const email = `auth-${randomUUID()}@example.com`;
  emails.push(email);
  stubSiteverify(true);
  const response = await call(auth, "/sign-up/email", {
    body: { name: "Petra Dvořáková", email, password },
    captcha: "XXXX.DUMMY.TOKEN.XXXX",
  });
  return { email, response };
}

describe("sign-up", () => {
  it("creates the user, a profile with the e-mail, and signs in with a hardened cookie", async () => {
    const { email, response } = await signUp();
    expect(response.status).toBe(200);
    const cookie = response.headers.getSetCookie().find((value) => value.startsWith("better-auth.session_token="));
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    expect(cookie).toMatch(/Path=\//);
    const user = await owner.user.findUniqueOrThrow({ where: { email }, include: { profile: true } });
    expect(user.profile).toMatchObject({ displayName: "Petra Dvořáková", email, locale: "cs" });
    expect(user.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7/); // uuidv7 from Postgres
  });

  it("requires a Turnstile token and a passing siteverify (T-AUTH-02)", async () => {
    const email = `auth-${randomUUID()}@example.com`;
    emails.push(email);
    const body = { name: "Bot", email, password: "kůň skáče přes 3 ploty" };
    expect((await call(auth, "/sign-up/email", { body })).status).toBe(400);
    stubSiteverify(false);
    expect((await call(auth, "/sign-up/email", { body, captcha: "forged" })).status).toBe(403);
    expect(await owner.user.findUnique({ where: { email } })).toBeNull();
  });

  it("refuses short and breached passwords", async () => {
    expect((await signUp("kratke")).response).toMatchObject({ status: 400, json: { code: "PASSWORD_TOO_SHORT" } });
    expect((await signUp("Password1234")).response).toMatchObject({ status: 400, json: { code: "PASSWORD_COMPROMISED" } });
  });

  it("refuses a second account for the same e-mail", async () => {
    const { email } = await signUp();
    stubSiteverify(true);
    const again = await call(auth, "/sign-up/email", {
      body: { name: "Again", email, password: "jiné dlouhé heslo 42" },
      captcha: "XXXX.DUMMY.TOKEN.XXXX",
    });
    expect(again.status).toBe(422);
  });

  it("answers the shared demo's addresses like any taken address (ADR 0019)", async () => {
    stubSiteverify(true);
    const response = await call(auth, "/sign-up/email", {
      body: { name: "Petra", email: "Petra@Example.com", password: "jiné dlouhé heslo 42" },
      captcha: "XXXX.DUMMY.TOKEN.XXXX",
    });
    expect(response).toMatchObject({ status: 422, json: { code: "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL" } });
  });

  it("uses __Secure- cookies over HTTPS", async () => {
    const secureAuth = createAuth(app, envFor("https://kmen.example.dev"));
    const email = `auth-${randomUUID()}@example.com`;
    emails.push(email);
    stubSiteverify(true);
    const response = await secureAuth.handler(
      new Request("https://kmen.example.dev/api/auth/sign-up/email", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "https://kmen.example.dev",
          "cf-connecting-ip": nextIp(),
          "x-captcha-response": "XXXX.DUMMY.TOKEN.XXXX",
        },
        body: JSON.stringify({ name: "Secure", email, password: "kůň skáče přes 3 ploty" }),
      }),
    );
    expect(response.status).toBe(200);
    const cookie = response.headers.getSetCookie().find((value) => value.includes("session_token="));
    expect(cookie).toMatch(/^__Secure-better-auth\.session_token=/);
    expect(cookie).toMatch(/; Secure/i);
  });
});

describe("sign-in, session and sign-out", () => {
  it("signs in, reads the session from the database, and revokes it on sign-out (T-AUTH-04)", async () => {
    const { email } = await signUp();
    const wrong = await call(auth, "/sign-in/email", { body: { email, password: "úplně jiné heslo 1" } });
    expect(wrong.status).toBe(401);
    const signedIn = await call(auth, "/sign-in/email", { body: { email, password: "kůň skáče přes 3 ploty" } });
    expect(signedIn.status).toBe(200);
    const cookie = sessionCookie(signedIn.headers);
    const session = await call(auth, "/get-session", { cookie, method: "GET" });
    expect(session.json).toMatchObject({ user: { email } });
    expect((await call(auth, "/sign-out", { cookie })).status).toBe(200);
    expect((await call(auth, "/get-session", { cookie, method: "GET" })).json).toBeNull();
  });

  it("rejects cross-site and origin-less mutations before Better Auth runs (T-IN-03)", async () => {
    const { email } = await signUp();
    const body = { email, password: "kůň skáče přes 3 ploty" };
    expect((await call(auth, "/sign-in/email", { body, origin: "https://evil.example" })).status).toBe(403);
    expect((await call(auth, "/sign-in/email", { body, origin: null })).status).toBe(403);
    stubSiteverify(true);
    const crossSiteSignUp = await call(auth, "/sign-up/email", {
      body: { name: "X", email: `auth-${randomUUID()}@example.com`, password: "kůň skáče přes 3 ploty" },
      captcha: "XXXX.DUMMY.TOKEN.XXXX",
      origin: "https://evil.example",
    });
    expect(crossSiteSignUp.status).toBe(403);
  });

  it("stops a client over the per-IP limit before any database work", async () => {
    const denied: RateLimit = { limit: () => Promise.resolve({ success: false }) };
    const request = new Request(`${ORIGIN}/api/auth/sign-in/email`, {
      method: "POST",
      headers: { origin: ORIGIN, "content-type": "application/json", "cf-connecting-ip": nextIp() },
      body: JSON.stringify({ email: "a@example.com", password: "whatever-long-1" }),
    });
    const failing = { handler: () => Promise.reject(new Error("must not be called")) };
    const response = await handleAuthRequest(request, { auth: failing, rateLimit: denied, accountLimit: () => Promise.reject(new Error("must not be called")), appUrl: ORIGIN });
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("60");
  });

  it("limits sign-in attempts per IP in the database (T-AUTH-01)", async () => {
    const ip = nextIp();
    // A fresh address, so the per-account limit (kept in the same table) has no earlier attempts.
    const email = `nobody-${randomUUID()}@example.com`;
    const statuses: number[] = [];
    for (let i = 0; i < 5; i += 1) {
      statuses.push((await call(auth, "/sign-in/email", { body: { email, password: "nesprávné heslo" }, ip })).status);
    }
    expect(statuses.slice(0, 3)).toEqual([401, 401, 401]);
    expect(statuses.slice(3)).toEqual([429, 429]);
    expect(await owner.rateLimit.count({ where: { key: { contains: ip } } })).toBeGreaterThan(0);
  });
});

describe("account endpoints", () => {
  it("are disabled when Kmen does not use them", async () => {
    const { response } = await signUp();
    const cookie = sessionCookie(response.headers);
    for (const path of ["/update-user", "/change-email", "/delete-user", "/request-password-reset", "/sign-in/social"]) {
      expect((await call(auth, path, { body: {}, cookie })).status, path).toBe(404);
    }
  });

  it("refuse a password change for the shared demo account (T-DEMO-01)", async () => {
    const { email, response } = await signUp();
    const cookie = sessionCookie(response.headers);
    const body = { currentPassword: "kůň skáče přes 3 ploty", newPassword: "nové dlouhé heslo 2026" };
    await owner.profile.updateMany({ where: { email }, data: { isDemo: true } });
    expect(await call(auth, "/change-password", { body, cookie })).toMatchObject({ status: 403, json: { code: "DEMO_LOCKED" } });
    await owner.profile.updateMany({ where: { email }, data: { isDemo: false } });
    expect((await call(auth, "/change-password", { body, cookie })).status).toBe(200);
  });
});

describe("session management endpoints (SEC-04)", () => {
  it("are switched off: nobody can list or revoke sessions, not even their own", async () => {
    const { email, response } = await signUp();
    expect(response.status).toBe(200);
    const fromA = await call(auth, "/sign-in/email", { body: { email, password: "kůň skáče přes 3 ploty" }, ip: "198.51.100.201" });
    const fromB = await call(auth, "/sign-in/email", { body: { email, password: "kůň skáče přes 3 ploty" }, ip: "198.51.100.202" });
    const cookie = sessionCookie(fromB.headers);
    const listed = await call(auth, "/list-sessions", { cookie, method: "GET" });
    expect(listed.status).toBe(404);
    expect(JSON.stringify(listed.json)).not.toContain("198.51.100.201");
    for (const path of ["/revoke-sessions", "/revoke-other-sessions"]) {
      expect((await call(auth, path, { cookie, body: {} })).status).toBe(404);
    }
    expect((await call(auth, "/revoke-session", { cookie, body: { token: sessionCookie(fromA.headers).split("=")[1] ?? "" } })).status).toBe(404);
    const user = await owner.user.findUniqueOrThrow({ where: { email }, select: { id: true } });
    expect(await owner.session.count({ where: { userId: user.id } })).toBe(3);
  });

  it("stores no IP address or user agent for the shared demo accounts", () => {
    const session = { userId: "u", ipAddress: "198.51.100.9", userAgent: "Firefox" };
    expect(withoutDemoClient(session, "petra@example.com")).toEqual({ userId: "u", ipAddress: null, userAgent: null });
    expect(withoutDemoClient(session, " Tomas@Example.com ")).toEqual({ userId: "u", ipAddress: null, userAgent: null });
    expect(withoutDemoClient(session, "jana@kancelar.cz")).toBe(session);
    expect(withoutDemoClient(session, null)).toBe(session);
  });
});

describe("display names (SEC-12)", () => {
  it("sign-up refuses a 121 character name and keeps a 120 character one", async () => {
    stubSiteverify(true);
    const long = `long-${randomUUID()}@example.com`;
    emails.push(long);
    const refused = await call(auth, "/sign-up/email", { body: { name: "J".repeat(121), email: long, password: "kůň skáče přes 3 ploty" }, captcha: "XXXX.DUMMY.TOKEN.XXXX" });
    expect(refused.status).toBe(400);
    expect(await owner.user.count({ where: { email: long } })).toBe(0);

    const fits = `fits-${randomUUID()}@example.com`;
    emails.push(fits);
    const accepted = await call(auth, "/sign-up/email", { body: { name: "J".repeat(120), email: fits, password: "kůň skáče přes 3 ploty" }, captcha: "XXXX.DUMMY.TOKEN.XXXX" });
    expect(accepted.status).toBe(200);
  });

  it("the database holds profiles to 1–120 characters", async () => {
    const { email } = await signUp();
    const user = await owner.user.findUniqueOrThrow({ where: { email }, select: { id: true } });
    await expect(owner.profile.update({ where: { id: user.id }, data: { displayName: "J".repeat(121) } })).rejects.toThrow(/profiles_display_name_chk/);
    await expect(owner.profile.update({ where: { id: user.id }, data: { displayName: "  " } })).rejects.toThrow(/profiles_display_name_chk/);
  });
});

describe("sign-in attempts per account (SEC-11)", () => {
  it("limits the 11th attempt for one e-mail within ten minutes, from different IPs, before the password check", async () => {
    const { email } = await signUp();
    const statuses: number[] = [];
    for (let i = 0; i < 11; i += 1) {
      statuses.push((await call(auth, "/sign-in/email", { body: { email: email.toUpperCase(), password: `nesprávné heslo ${i}` } })).status);
    }
    expect(statuses.slice(0, 10).every((status) => status === 401)).toBe(true);
    expect(statuses[10]).toBe(429);
    const right = await call(auth, "/sign-in/email", { body: { email, password: "kůň skáče přes 3 ploty" } });
    expect(right.status).toBe(429);
    expect(Number(right.headers.get("retry-after"))).toBeGreaterThan(500);
  });

  it("counts only failed attempts: eleven successful sign-ins in a row all pass (SEC-23)", async () => {
    const { email } = await signUp();
    const statuses: number[] = [];
    for (let i = 0; i < 11; i += 1) {
      statuses.push((await call(auth, "/sign-in/email", { body: { email, password: "kůň skáče přes 3 ploty" } })).status);
    }
    expect(statuses).toEqual(Array.from({ length: 11 }, () => 200));
    // Failures still count: ten of them, then the right password is refused before the check.
    for (let i = 0; i < 10; i += 1) {
      expect((await call(auth, "/sign-in/email", { body: { email, password: `nesprávné heslo ${i}` } })).status).toBe(401);
    }
    expect((await call(auth, "/sign-in/email", { body: { email, password: "kůň skáče přes 3 ploty" } })).status).toBe(429);
  });

  it("refuses a sign-in body the limit cannot read before the password check (SEC-11 re-check)", async () => {
    const { email } = await signUp();
    const send = async (contentType: string, body: string) => {
      const request = new Request(`${ORIGIN}/api/auth/sign-in/email`, { method: "POST", headers: { "content-type": contentType, origin: ORIGIN, "cf-connecting-ip": nextIp() }, body });
      return (await handleAuthRequest(request, { auth, rateLimit: allowAll, accountLimit: accountLimit(app), appUrl: ORIGIN })).status;
    };
    const password = "kůň skáče přes 3 ploty";
    expect(await send("text/plain", JSON.stringify({ email, password }))).toBe(400);
    expect(await send("application/x-www-form-urlencoded", new URLSearchParams([["email", "jiny@example.com"], ["email", email], ["password", password]]).toString())).toBe(400);
    expect(await send("application/x-www-form-urlencoded", new URLSearchParams({ email, password }).toString())).toBe(200);
  });

  it("starts a new window after ten minutes", async () => {
    let now = Date.UTC(2026, 11, 14, 9, 0);
    const limit = accountLimit(app, () => now);
    const email = `window-${randomUUID()}@example.com`;
    for (let i = 0; i < 10; i += 1) {
      expect(await limit(email)).toEqual({ allowed: true });
    }
    expect(await limit(email)).toEqual({ allowed: false, retryAfterSeconds: 600 });
    now += 10 * 60_000 + 1;
    expect(await limit(email)).toEqual({ allowed: true });
  });
});
