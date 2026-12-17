import "server-only";

import type { ScheduledTask } from "../jobs/scheduled";

/** Rate-limit counters older than this are stale (the longest window is 60 s). */
const RATE_LIMIT_KEEP_MS = 24 * 60 * 60 * 1000;

/**
 * Daily clean-up of Better Auth's tables (ADR 0011): expired sessions and
 * verification values, and stale rate-limit counters. The login role owns
 * schema `auth` (ADR 0006), so no organisation context is involved.
 */
export const expiredSessionsTask: ScheduledTask = {
  name: "expired_sessions",
  async run({ db, now }) {
    const [sessions, verifications, counters] = await Promise.all([
      db.session.deleteMany({ where: { expiresAt: { lt: now } } }),
      db.verification.deleteMany({ where: { expiresAt: { lt: now } } }),
      db.rateLimit.deleteMany({ where: { lastRequest: { lt: BigInt(now.getTime() - RATE_LIMIT_KEEP_MS) } } }),
    ]);
    return sessions.count + verifications.count + counters.count;
  },
};
