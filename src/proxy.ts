import { type NextRequest, NextResponse } from "next/server";

import { hasSessionCookie, isProtectedPath } from "@/server/auth/session-cookie";
import { applySecurityHeaders, buildContentSecurityPolicy, createNonce, rendersTurnstile } from "@/server/security/headers";

/**
 * Runs before every matched request (ADR 0002). It does exactly two things:
 * 1. sets the CSP with a fresh nonce and the other security headers;
 * 2. sends visitors without a session cookie from `/app/**` to sign-in.
 * It never authorises: pages, actions and route handlers verify the session
 * and RLS filters every query (threat T-AZ-01).
 */
export function proxy(request: NextRequest): NextResponse {
  const nonce = createNonce();
  const contentSecurityPolicy = buildContentSecurityPolicy({
    nonce,
    isDev: process.env.NODE_ENV === "development",
    upgradeInsecureRequests: request.nextUrl.protocol === "https:",
    allowTurnstile: rendersTurnstile(request.nextUrl.pathname),
  });

  let response: NextResponse;
  if (isProtectedPath(request.nextUrl.pathname) && !hasSessionCookie(request.cookies)) {
    const signIn = new URL("/sign-in", request.url);
    signIn.searchParams.set("next", `${request.nextUrl.pathname}${request.nextUrl.search}`);
    response = NextResponse.redirect(signIn);
  } else {
    // Next.js reads the nonce from the request's CSP header and applies it to
    // its own scripts; `x-nonce` is for our own <Script> tags.
    const requestHeaders = new Headers(request.headers);
    requestHeaders.set("x-nonce", nonce);
    requestHeaders.set("Content-Security-Policy", contentSecurityPolicy);
    response = NextResponse.next({ request: { headers: requestHeaders } });
  }

  applySecurityHeaders(response.headers, contentSecurityPolicy);
  return response;
}

export const config = {
  matcher: [
    {
      // Everything except build assets, which Workers Static Assets serves
      // directly (headers from public/_headers).
      source: "/((?!_next/static|_next/image|favicon.ico).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
