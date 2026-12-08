/**
 * Per-IP limit on the auth endpoints with the Workers Rate Limiting binding
 * (T-AUTH-01). Cloudflare sets `cf-connecting-ip` on every request; it cannot
 * be supplied by the client in production. Counts are approximate and per
 * location — the database-backed Better Auth limiter is the second layer.
 */
export async function allowAuthAttempt(binding: RateLimit, request: Request): Promise<boolean> {
  const ip = request.headers.get("cf-connecting-ip") ?? "unknown";
  const { success } = await binding.limit({ key: `auth:${ip}` });
  return success;
}

/** Seconds a client should wait after a 429; the binding's window (wrangler.jsonc). */
export const AUTH_RETRY_AFTER_SECONDS = 60;
