import "server-only";

import { z } from "zod";

import type { Db } from "../db/create";
import { sha256Hex } from "../security/tokens";

/**
 * Sign-in attempts per account (SEC-11, T-AUTH-01): the per-IP limits stop
 * one client, not a botnet trying one password per address against a known
 * e-mail. Ten attempts per account in a fixed ten-minute window, counted in
 * Better Auth's `auth.rate_limits` table (the Workers binding only counts per
 * 10 or 60 s). The key holds a hash of the address, never the address. The
 * shared demo signs in through its own route and is not counted here.
 *
 * Every attempt takes a slot before the password check, so concurrent
 * requests cannot overshoot; a sign-in that succeeds gives its slot back, so
 * only failures count (SEC-23).
 */
export const ACCOUNT_SIGN_IN_LIMIT = 10;
export const ACCOUNT_SIGN_IN_WINDOW_MS = 10 * 60_000;

export interface AccountLimit {
  (email: string): Promise<{ allowed: true } | { allowed: false; retryAfterSeconds: number }>;
  /** Gives back the slot of a sign-in that succeeded. */
  refund?: (email: string) => Promise<void>;
}

const emailSchema = z.object({ email: z.string().min(1).max(320) });

/** The e-mail of a sign-in body, normalised as Better Auth stores it, or null. */
export function signInEmailOf(body: unknown): string | null {
  const parsed = emailSchema.safeParse(body);
  return parsed.success ? parsed.data.email.trim().toLowerCase() : null;
}

async function keyOf(email: string): Promise<string> {
  return `signin-account:${await sha256Hex(email)}`;
}

export function accountLimit(db: Db, now: () => number = Date.now): AccountLimit {
  const take = async (email: string): ReturnType<AccountLimit> => {
    const at = now();
    const key = await keyOf(email);
    const windowStart = BigInt(at - ACCOUNT_SIGN_IN_WINDOW_MS);
    const [row] = await db.$queryRaw<{ count: number; started: bigint }[]>`
      INSERT INTO auth.rate_limits (key, count, last_request) VALUES (${key}, 1, ${BigInt(at)})
      ON CONFLICT (key) DO UPDATE SET
        count = CASE WHEN auth.rate_limits.last_request < ${windowStart} THEN 1 ELSE auth.rate_limits.count + 1 END,
        last_request = CASE WHEN auth.rate_limits.last_request < ${windowStart} THEN ${BigInt(at)} ELSE auth.rate_limits.last_request END
      RETURNING count, last_request AS started`;
    if (row === undefined || row.count <= ACCOUNT_SIGN_IN_LIMIT) {
      return { allowed: true };
    }
    const retryAfterSeconds = Math.max(1, Math.ceil((Number(row.started) + ACCOUNT_SIGN_IN_WINDOW_MS - at) / 1000));
    return { allowed: false, retryAfterSeconds };
  };
  const refund = async (email: string): Promise<void> => {
    const key = await keyOf(email);
    await db.$executeRaw`UPDATE auth.rate_limits SET count = greatest(count - 1, 0) WHERE key = ${key}`;
  };
  return Object.assign(take, { refund });
}
