import "server-only";

import { z } from "zod";

import type { Db } from "../db/create";
import { existingOrgs } from "../jobs/maintenance";
import type { ScheduledTask } from "../jobs/scheduled";

/**
 * Files of deleted organisations (T-PRIV-03, ADR 0007). Every statement key
 * starts with `org/{orgId}/` (statement-store.ts); deleting an organisation
 * removes its rows by cascade, and this nightly sweep removes the prefixes
 * whose organisation no longer exists — whether the owner deleted it or a
 * sandbox expired. Listing and deleting go through the R2 binding only.
 * Only canonical (lower-case) ids are considered: Postgres returns ids in
 * that form, so an upper-case prefix would never match and would be deleted
 * although its organisation exists (SEC-05). Keys are built from canonical
 * ids and the database refuses any other prefix, so such a prefix is left
 * alone rather than guessed at.
 */

export type OrgFilesBucket = Pick<R2Bucket, "list" | "delete">;

const ROOT = "org/";
const PAGE = 1_000;
const orgIdSchema = z.uuid();

function isCanonicalOrgId(id: string): boolean {
  return id === id.toLowerCase() && orgIdSchema.safeParse(id).success;
}

/** Deletes every object under `prefix`, a page of up to 1,000 keys at a time. */
export async function deletePrefix(bucket: OrgFilesBucket, prefix: string): Promise<number> {
  let deleted = 0;
  for (;;) {
    const page = await bucket.list({ prefix, limit: PAGE });
    const keys = page.objects.map((object) => object.key);
    if (keys.length > 0) {
      await bucket.delete(keys);
      deleted += keys.length;
    }
    if (!page.truncated || keys.length === 0) {
      return deleted;
    }
  }
}

/** Removes the R2 prefixes of organisations that no longer exist; returns how many. */
export async function sweepOrphanedOrgFiles(db: Db, bucket: OrgFilesBucket): Promise<number> {
  let removed = 0;
  let cursor: string | undefined;
  do {
    const page = await bucket.list({ prefix: ROOT, delimiter: "/", limit: PAGE, ...(cursor === undefined ? {} : { cursor }) });
    const ids = page.delimitedPrefixes.map((prefix) => prefix.slice(ROOT.length, -1)).filter(isCanonicalOrgId);
    const existing = await existingOrgs(db, ids);
    for (const id of ids) {
      if (!existing.has(id)) {
        await deletePrefix(bucket, `${ROOT}${id}/`);
        removed += 1;
      }
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor !== undefined);
  return removed;
}

export const orphanedOrgFilesTask: ScheduledTask = {
  name: "orphaned_files",
  run: ({ db, env }) => sweepOrphanedOrgFiles(db, env.STATEMENTS),
};
