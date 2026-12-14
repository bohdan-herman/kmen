import { z } from "zod";

/**
 * Server-side check of a Cloudflare Turnstile token (T-AUTH-02). Better Auth's
 * captcha plugin covers sign-up; endpoints outside Better Auth (the demo
 * sign-in, SEC-01) call this. A token is single use; anything but an explicit
 * `success: true` — a network error included — counts as a failed check.
 */

export const SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

/** Cloudflare's tokens are at most 2,048 characters. */
const tokenSchema = z.string().min(1).max(2048);
const answerSchema = z.object({ success: z.boolean() });

export async function verifyTurnstile(token: unknown, secretKey: string, remoteIp: string | null, fetchFn: typeof fetch = fetch): Promise<boolean> {
  const parsed = tokenSchema.safeParse(token);
  if (!parsed.success) {
    return false;
  }
  const body = new URLSearchParams({ secret: secretKey, response: parsed.data });
  if (remoteIp !== null) {
    body.set("remoteip", remoteIp);
  }
  try {
    const response = await fetchFn(SITEVERIFY_URL, { method: "POST", body, signal: AbortSignal.timeout(5_000) });
    return answerSchema.safeParse(await response.json()).data?.success === true;
  } catch {
    return false;
  }
}
