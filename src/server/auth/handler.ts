import "server-only";

import { log } from "../log";
import type { AccountLimit } from "./account-limit";
import { signInEmailOf } from "./account-limit";
import { hasTrustedOrigin } from "../security/origin";
import { allowAuthAttempt, AUTH_RETRY_AFTER_SECONDS } from "../security/rate-limit";

export interface AuthHandlerDependencies {
  auth: { handler: (request: Request) => Promise<Response> };
  rateLimit: RateLimit;
  /** Sign-in attempts per account (SEC-11), after the per-IP limit. */
  accountLimit: AccountLimit;
  appUrl: string;
}

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * `/api/auth/*` in front of Better Auth. Mutations must come from our own
 * origin (T-IN-03) — Better Auth checks Origin only when cookies are sent, so
 * a cross-site sign-in or sign-up would otherwise pass — and are limited per
 * client IP before any password hashing or database work, and sign-ins also
 * per account (T-AUTH-01, SEC-11).
 */
export async function handleAuthRequest(request: Request, deps: AuthHandlerDependencies): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") {
    if (!hasTrustedOrigin(request, deps.appUrl)) {
      log.warn("auth.untrusted_origin", { route: new URL(request.url).pathname, status: 403 });
      return Response.json({ code: "FORBIDDEN" }, { status: 403, headers: NO_STORE });
    }
    if (!(await allowAuthAttempt(deps.rateLimit, request))) {
      log.warn("auth.rate_limited", { route: new URL(request.url).pathname, status: 429 });
      return Response.json(
        { code: "RATE_LIMITED" },
        { status: 429, headers: { ...NO_STORE, "Retry-After": String(AUTH_RETRY_AFTER_SECONDS) } },
      );
    }
    if (new URL(request.url).pathname === "/api/auth/sign-in/email") {
      return signInWithAccountLimit(request, deps);
    }
  }
  return deps.auth.handler(request);
}

/**
 * The e-mail of a sign-in body in either encoding Better Auth accepts. Null
 * for anything else (another media type, no e-mail, the e-mail twice in a
 * form), which is refused: a body the limit cannot read must not reach the
 * password check (SEC-11 re-check).
 */
async function signInEmailFrom(request: Request): Promise<string | null> {
  const mediaType = (request.headers.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase();
  if (mediaType === "application/json") {
    return signInEmailOf(await request.clone().json().catch(() => null));
  }
  if (mediaType === "application/x-www-form-urlencoded") {
    const emails = new URLSearchParams(await request.clone().text()).getAll("email");
    return emails.length === 1 ? signInEmailOf({ email: emails[0] }) : null;
  }
  return null;
}

async function signInWithAccountLimit(request: Request, deps: AuthHandlerDependencies): Promise<Response> {
  const email = await signInEmailFrom(request);
  if (email === null) {
    return Response.json({ code: "VALIDATION" }, { status: 400, headers: NO_STORE });
  }
  const verdict = await deps.accountLimit(email);
  if (!verdict.allowed) {
    log.warn("auth.account_rate_limited", { route: "/api/auth/sign-in/email", status: 429 });
    return Response.json({ code: "RATE_LIMITED" }, { status: 429, headers: { ...NO_STORE, "Retry-After": String(verdict.retryAfterSeconds) } });
  }
  const response = await deps.auth.handler(request);
  if (response.ok) {
    await deps.accountLimit.refund?.(email);
  }
  return response;
}
