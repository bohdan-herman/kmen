import "server-only";

import type { Db } from "../db/create";
import type { UserContext } from "../db/tx";

/**
 * Cross-tenant discovery for Cron (ADR 0011): the login role reads ids and
 * counts through the `app.maintenance_*()` definer functions, and every
 * write then happens through `withUserTx` as the organisation's current
 * owner (`ownerContext`), so RLS applies to maintenance as to any request.
 */

export interface OwnedOrg {
  org_id: string;
  owner_user_id: string;
}

export interface DiscardedFile extends OwnedOrg {
  file_id: string;
  r2_key: string;
}

/** Discarded files keep their bytes this long (undo window, ADR 0007). */
export const DISCARDED_FILE_RETENTION = "7 days";

/** The RLS context of a Cron task acting as an organisation's owner. */
export function ownerContext(org: OwnedOrg, task: string): UserContext & { orgId: string } {
  return { userId: org.owner_user_id, orgId: org.org_id, requestId: `cron:${task}:${org.org_id}` };
}

export function orgsNeedingRollover(db: Db, asOf: string): Promise<OwnedOrg[]> {
  return db.$queryRaw<OwnedOrg[]>`SELECT org_id, owner_user_id FROM app.maintenance_orgs_needing_rollover(${asOf}::date)`;
}

export function expiredSandboxes(db: Db, asOf: Date): Promise<OwnedOrg[]> {
  return db.$queryRaw<OwnedOrg[]>`SELECT org_id, owner_user_id FROM app.maintenance_expired_sandboxes(${asOf})`;
}

export function orgsWithExpiredInvitations(db: Db, asOf: Date): Promise<OwnedOrg[]> {
  return db.$queryRaw<OwnedOrg[]>`SELECT org_id, owner_user_id FROM app.maintenance_expired_invitations(${asOf})`;
}

export function discardedFiles(db: Db): Promise<DiscardedFile[]> {
  return db.$queryRaw<DiscardedFile[]>`
    SELECT org_id, file_id, r2_key, owner_user_id
    FROM app.maintenance_discarded_files(${DISCARDED_FILE_RETENTION}::interval)`;
}

/** Which of `ids` are organisations that still exist. */
export async function existingOrgs(db: Db, ids: readonly string[]): Promise<Set<string>> {
  if (ids.length === 0) {
    return new Set();
  }
  const rows = await db.$queryRaw<{ org_id: string }[]>`SELECT org_id FROM app.maintenance_existing_orgs(${[...ids]}::uuid[])`;
  return new Set(rows.map((row) => row.org_id));
}

export interface JobHealth {
  deadJobs: number;
  stuckJobs: number;
}

export async function jobHealth(db: Db, since: Date): Promise<JobHealth> {
  const [row] = await db.$queryRaw<{ dead_jobs: bigint; stuck_jobs: bigint }[]>`
    SELECT dead_jobs, stuck_jobs FROM app.maintenance_job_health(${since})`;
  return { deadJobs: Number(row?.dead_jobs ?? 0n), stuckJobs: Number(row?.stuck_jobs ?? 0n) };
}

/** Size of the database in bytes, for the self-check's storage alarm (SEC-01). */
export async function databaseBytes(db: Db): Promise<number> {
  const [row] = await db.$queryRaw<{ bytes: bigint }[]>`SELECT app.maintenance_database_bytes() AS bytes`;
  return Number(row?.bytes ?? 0n);
}
