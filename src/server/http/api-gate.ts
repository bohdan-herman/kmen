import "server-only";

import type { MemberContext } from "../auth/context";
import type { Db } from "../db/client";
import type { JobQueue } from "../jobs/producer";
import { hasTrustedOrigin } from "../security/origin";
import { allowAttempt } from "../security/rate-limit";
import type { StatementStore } from "../storage/statement-store";
import { errorResponse, rateLimitedResponse } from "./responses";

/** What the import and file route handlers need; injected so integration tests can drive them. */
export interface ApiDeps {
  db: Db;
  appUrl: string;
  /** RL_INGEST: 60 requests per 10 s per user (wrangler.jsonc). */
  ingestLimit: RateLimit;
  store: StatementStore;
  /** The jobs queue (`JOBS`): matching runs after `complete`. */
  jobs: JobQueue;
  /** The verified session's user id, or null. */
  userId(): Promise<string | null>;
  /** The caller's membership in `orgId` read through RLS, or null. */
  member(orgId: string): Promise<MemberContext | null>;
}

export const INGEST_RETRY_AFTER_SECONDS = 10;

/**
 * The checks every statement and import route runs first, in this order:
 * Origin on mutations (T-IN-03), a verified session (401), membership of the
 * organisation and a manager role — advisors and strangers get 404, never
 * 403 (architecture §6.1) — and the per-user ingest rate limit (T-IN-02).
 * RLS repeats the role check in the database.
 */
export async function gateManager(request: Request, deps: ApiDeps, orgId: unknown): Promise<{ ok: true; member: MemberContext } | { ok: false; response: Response }> {
  if (!hasTrustedOrigin(request, deps.appUrl)) {
    return { ok: false, response: errorResponse("FORBIDDEN") };
  }
  if ((await deps.userId()) === null) {
    return { ok: false, response: errorResponse("UNAUTHENTICATED") };
  }
  const member = typeof orgId === "string" ? await deps.member(orgId) : null;
  if (member === null || member.role === "advisor") {
    return { ok: false, response: errorResponse("NOT_FOUND") };
  }
  if (!(await allowAttempt(deps.ingestLimit, `ingest:${member.userId}`))) {
    return { ok: false, response: rateLimitedResponse(INGEST_RETRY_AFTER_SECONDS) };
  }
  return { ok: true, member };
}

/** `?orgId=` of routes whose body is not JSON (file bytes, chunks, downloads, polling). */
export function orgIdParam(request: Request): string | null {
  return new URL(request.url).searchParams.get("orgId");
}
