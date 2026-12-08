/**
 * Session cookie presence — a UX shortcut for `proxy.ts`, never an
 * authorisation decision (threat T-AZ-01). Every page, action and route
 * handler verifies the session itself.
 *
 * Better Auth's default cookie names; the `__Secure-` prefix is used over
 * HTTPS. M1 confirms them against the configured Better Auth instance.
 */
export const SESSION_COOKIE_NAMES = ["__Secure-better-auth.session_token", "better-auth.session_token"] as const;

interface CookieReader {
  has(name: string): boolean;
}

export function hasSessionCookie(cookies: CookieReader): boolean {
  return SESSION_COOKIE_NAMES.some((name) => cookies.has(name));
}

/** Tenant pages live under `/app`; everything else is public. */
export function isProtectedPath(pathname: string): boolean {
  return pathname === "/app" || pathname.startsWith("/app/");
}
