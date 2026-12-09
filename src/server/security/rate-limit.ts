/**
 * Per-client limits with the Workers Rate Limiting binding (T-AUTH-01).
 * Cloudflare sets `cf-connecting-ip` on every request; it cannot be supplied
 * by the client in production. Counts are approximate and per location — the
 * database-backed Better Auth limiter is the second layer on its endpoints.
 */
export function clientIp(headers: Headers): string {
  return headers.get("cf-connecting-ip") ?? "unknown";
}

/** One attempt under `key` (e.g. `auth:<ip>`, `reset-issue:<user id>`). */
export async function allowAttempt(binding: RateLimit, key: string): Promise<boolean> {
  const { success } = await binding.limit({ key });
  return success;
}

export async function allowAuthAttempt(binding: RateLimit, request: Request): Promise<boolean> {
  return allowAttempt(binding, `auth:${clientIp(request.headers)}`);
}

/** Seconds a client should wait after a 429; the binding's window (wrangler.jsonc). */
export const AUTH_RETRY_AFTER_SECONDS = 60;
