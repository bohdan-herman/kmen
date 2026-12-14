import "server-only";

import { betterAuth } from "better-auth/minimal";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { APIError, createAuthMiddleware, getSessionFromCtx } from "better-auth/api";
import { nextCookies } from "better-auth/next-js";
import { captcha } from "better-auth/plugins/captcha";

import { isBreachedPassword, PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from "@/shared/auth/password-policy";
import { isDemoEmail } from "@/shared/demo-accounts";

import type { Db } from "../db/client";
import { withUserTx } from "../db/tx";
import type { ServerEnv } from "../env";
import { errorFields, log } from "../log";

export const AUTH_BASE_PATH = "/api/auth";

const DAY_SECONDS = 24 * 60 * 60;

/**
 * Better Auth endpoints Kmen does not use. Disabled so they are not attack
 * surface: no e-mail in the MVP (verification, reset, change e-mail), no
 * social sign-in, no account deletion by the user, and the profile lives in
 * `public.profiles`, not in Better Auth's user record. Session listing and
 * revocation are off too: everyone who enters the shared demo signs in as the
 * same user, and those endpoints would show them each other's IP addresses
 * and user agents and let them sign each other out (SEC-04).
 */
const DISPLAY_NAME_MAX_LENGTH = 120;

const DISABLED_PATHS = [
  "/account-info",
  "/callback/:id",
  "/change-email",
  "/delete-user",
  "/delete-user/callback",
  "/get-access-token",
  "/link-social",
  "/list-accounts",
  "/list-sessions",
  "/refresh-token",
  "/request-password-reset",
  "/reset-password",
  "/reset-password/:token",
  "/revoke-other-sessions",
  "/revoke-session",
  "/revoke-sessions",
  "/send-verification-email",
  "/sign-in/social",
  "/unlink-account",
  "/update-session",
  "/update-user",
  "/verify-email",
  "/verify-password",
];

/**
 * A demo session keeps no IP address or user agent (SEC-04): the shared demo
 * accounts are used by every visitor, and those are personal data.
 */
export function withoutDemoClient<T extends { ipAddress?: string | null; userAgent?: string | null }>(session: T, email: string | null): T {
  return email !== null && isDemoEmail(email) ? { ...session, ipAddress: null, userAgent: null } : session;
}

function stringFromBody(body: unknown, field: "email" | "name" | "password" | "newPassword"): string | undefined {
  if (typeof body === "object" && body !== null && field in body) {
    const value = (body as Record<string, unknown>)[field];
    return typeof value === "string" ? value : undefined;
  }
  return undefined;
}

/**
 * Better Auth for one request (ADR 0006): built with the request's Prisma
 * client, because a Worker must not keep database I/O across requests.
 * It runs as the login role `kmen_app`, which only has privileges on schema
 * `auth`; the profile trigger creates `public.profiles` rows.
 */
export function createAuth(db: Db, env: ServerEnv) {
  const secure = env.APP_URL.startsWith("https://");
  return betterAuth({
    appName: "Kmen",
    baseURL: env.APP_URL,
    basePath: AUTH_BASE_PATH,
    secret: env.BETTER_AUTH_SECRET,
    trustedOrigins: [new URL(env.APP_URL).origin],
    database: prismaAdapter(db, { provider: "postgresql" }),
    emailAndPassword: {
      enabled: true,
      minPasswordLength: PASSWORD_MIN_LENGTH,
      maxPasswordLength: PASSWORD_MAX_LENGTH,
      autoSignIn: true,
      requireEmailVerification: false,
    },
    // No cookie cache: every request checks auth.sessions, so sign-out and
    // revocation take effect at once (T-AUTH-04).
    session: { expiresIn: 7 * DAY_SECONDS, updateAge: DAY_SECONDS, cookieCache: { enabled: false } },
    // Stored in auth.rate_limits so every isolate shares the counters; the
    // per-IP Workers binding in the route handler is the first layer.
    rateLimit: { enabled: true, storage: "database" },
    advanced: {
      // Workers do not send X-Forwarded-For; without this every client would
      // share one rate-limit bucket.
      ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] },
      // Ids come from Postgres (uuidv7()).
      database: { generateId: "uuid" },
      // Explicit: Better Auth skips its origin check by default under test
      // runners, and the tests must see production behaviour.
      disableOriginCheck: false,
      useSecureCookies: secure,
      defaultCookieAttributes: { httpOnly: true, secure, sameSite: "lax", path: "/" },
    },
    disabledPaths: DISABLED_PATHS,
    databaseHooks: {
      session: {
        create: {
          before: async (session) => {
            const user = await db.user.findUnique({ where: { id: session.userId }, select: { email: true } });
            return { data: withoutDemoClient(session, user?.email ?? null) };
          },
        },
      },
    },
    telemetry: { enabled: false },
    // Better Auth's messages can contain e-mail addresses; only the level and
    // the safe fields of an error reach our logs (T-PRIV-01).
    logger: {
      level: "warn",
      log: (level, _message, ...args: unknown[]) => {
        const error = args.find((arg) => arg instanceof Error);
        const fields = error === undefined ? {} : errorFields(error);
        if (level === "error") {
          log.error("auth.library_error", fields);
        } else {
          log.warn("auth.library_warning", fields);
        }
      },
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        // Profiles hold 1–120 characters (SEC-12), like the sign-up form.
        if (ctx.path === "/sign-up/email" && (stringFromBody(ctx.body, "name") ?? "").trim().length > DISPLAY_NAME_MAX_LENGTH) {
          throw APIError.from("BAD_REQUEST", { code: "NAME_TOO_LONG", message: "Name is too long" });
        }
        if (ctx.path === "/sign-up/email" && isBreachedPassword(stringFromBody(ctx.body, "password") ?? "")) {
          throw APIError.from("BAD_REQUEST", { code: "PASSWORD_COMPROMISED", message: "Password appears in a breach" });
        }
        // The demo addresses belong to the nightly demo (ADR 0019); answered like any taken address.
        if (ctx.path === "/sign-up/email" && isDemoEmail(stringFromBody(ctx.body, "email") ?? "")) {
          throw APIError.from("UNPROCESSABLE_ENTITY", { code: "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL", message: "User already exists" });
        }
        if (ctx.path === "/change-password") {
          if (isBreachedPassword(stringFromBody(ctx.body, "newPassword") ?? "")) {
            throw APIError.from("BAD_REQUEST", { code: "PASSWORD_COMPROMISED", message: "Password appears in a breach" });
          }
          // The shared demo account keeps its published password (T-DEMO-01).
          const session = await getSessionFromCtx(ctx);
          if (session !== null) {
            const profile = await withUserTx(
              db,
              { userId: session.user.id, orgId: null, requestId: crypto.randomUUID() },
              (tx) => tx.profile.findUnique({ where: { id: session.user.id }, select: { isDemo: true } }),
            );
            if (profile?.isDemo === true) {
              throw APIError.from("FORBIDDEN", { code: "DEMO_LOCKED", message: "The demo account cannot change its password" });
            }
          }
        }
      }),
    },
    plugins: [
      // Turnstile on sign-up only (ADR 0006); sign-in is covered by the rate limits.
      captcha({ provider: "cloudflare-turnstile", secretKey: env.TURNSTILE_SECRET_KEY, endpoints: ["/sign-up/email"] }),
      // Lets server actions (sign-out, change password) set and clear cookies; must stay last.
      nextCookies(),
    ],
  });
}

export type Auth = ReturnType<typeof createAuth>;
