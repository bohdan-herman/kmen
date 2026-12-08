import "server-only";

import { log } from "../log";
import { hasTrustedOrigin } from "../security/origin";
import { allowAuthAttempt, AUTH_RETRY_AFTER_SECONDS } from "../security/rate-limit";

export interface AuthHandlerDependencies {
  auth: { handler: (request: Request) => Promise<Response> };
  rateLimit: RateLimit;
  appUrl: string;
}

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * `/api/auth/*` in front of Better Auth. Mutations must come from our own
 * origin (T-IN-03) — Better Auth checks Origin only when cookies are sent, so
 * a cross-site sign-in or sign-up would otherwise pass — and are limited per
 * client IP before any password hashing or database work (T-AUTH-01).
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
  }
  return deps.auth.handler(request);
}
