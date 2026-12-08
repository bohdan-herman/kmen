import "server-only";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * CSRF guard for mutating route handlers (threat T-IN-03). Server actions get
 * Next's own origin check; route handlers call this before doing anything.
 *
 * Browsers send `Origin` on every cross-site and same-site non-GET request, so
 * a missing or `null` Origin on a mutation is rejected (deny by default).
 */
export function hasTrustedOrigin(request: Request, appUrl: string): boolean {
  if (SAFE_METHODS.has(request.method.toUpperCase())) {
    return true;
  }
  const origin = request.headers.get("origin");
  return origin !== null && origin === new URL(appUrl).origin;
}
