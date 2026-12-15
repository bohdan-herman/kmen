import { randomUUID } from "node:crypto";

import { hashPassword } from "better-auth/crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { type Auth, createAuth } from "@/server/auth/better-auth";
import { ACCOUNT_SIGN_IN_LIMIT, accountLimit } from "@/server/auth/account-limit";
import { handleAuthRequest } from "@/server/auth/handler";
import type { PrismaClient } from "@/server/db/generated/client";
import { parseServerEnv } from "@/server/env";

import { FakeQueue, MemoryBucket } from "../support/bindings";
import { appDatabaseUrl, createAppDb, createOwnerDb } from "../support/db";

/**
 * SEC-11 re-check (2026-12-15, docs/security/reviews/M9.md): the per-account
 * sign-in limit reads the e-mail from a JSON body only, but Better Auth also
 * accepts `application/x-www-form-urlencoded` on /sign-in/email. A form body
 * skips the counter and reaches the password check. FAILS on c0e0d0d.
 */
const ORIGIN = "http://localhost:3000";
const PASSWORD = "kůň skáče přes 3 ploty";
const allowAll: RateLimit = { limit: () => Promise.resolve({ success: true }) };

let owner: PrismaClient;
let app: PrismaClient;
let auth: Auth;
const email = `recheck-sec11-${randomUUID()}@example.com`;
let ip = 0;

beforeAll(async () => {
  owner = createOwnerDb();
  app = createAppDb();
  auth = createAuth(
    app,
    parseServerEnv({
      APP_ENV: "local",
      APP_URL: ORIGIN,
      HYPERDRIVE: { connectionString: appDatabaseUrl() },
      BETTER_AUTH_SECRET: "test-secret-".repeat(4),
      TURNSTILE_SITE_KEY: "1x00000000000000000000BB",
      TURNSTILE_SECRET_KEY: "1x0000000000000000000000000000000AA",
      RL_AUTH: allowAll,
      RL_INGEST: allowAll,
      STATEMENTS: new MemoryBucket().asBinding(),
      JOBS: new FakeQueue().asBinding(),
    }),
  );
  const user = await owner.user.create({ data: { name: "Recheck", email, emailVerified: true } });
  await owner.account.create({ data: { userId: user.id, accountId: user.id, providerId: "credential", password: await hashPassword(PASSWORD) } });
});

afterAll(async () => {
  await owner.user.deleteMany({ where: { email } });
  await owner.rateLimit.deleteMany({ where: { key: { startsWith: "signin-account:" }, lastRequest: { gt: BigInt(Date.now() - 3_600_000) } } });
  await Promise.all([owner.$disconnect(), app.$disconnect()]);
});

async function signIn(body: string, contentType: string): Promise<number> {
  ip += 1;
  const request = new Request(`${ORIGIN}/api/auth/sign-in/email`, {
    method: "POST",
    headers: { "content-type": contentType, origin: ORIGIN, "cf-connecting-ip": `203.0.113.${String(ip)}` },
    body,
  });
  const response = await handleAuthRequest(request, { auth, rateLimit: allowAll, accountLimit: accountLimit(app), appUrl: ORIGIN });
  return response.status;
}

describe("SEC-11 re-check — the per-account limit holds whatever the body encoding", () => {
  it("refuses a form-encoded sign-in once the account's attempts are spent", async () => {
    for (let attempt = 0; attempt < ACCOUNT_SIGN_IN_LIMIT; attempt += 1) {
      expect(await signIn(JSON.stringify({ email, password: "wrong password 123" }), "application/json")).toBe(401);
    }
    expect(await signIn(JSON.stringify({ email, password: PASSWORD }), "application/json")).toBe(429);
    expect(await signIn(new URLSearchParams({ email, password: PASSWORD }).toString(), "application/x-www-form-urlencoded")).toBe(429);
  });
});
