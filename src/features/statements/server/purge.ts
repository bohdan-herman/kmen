import "server-only";

import type { Db } from "@/server/db/create";
import type { MemberContext } from "@/server/auth/context";
import { type Tx, withUserTx } from "@/server/db/tx";
import { type DiscardedFile, discardedFiles, ownerContext } from "@/server/jobs/maintenance";
import { forEachOrg, type ScheduledTask } from "@/server/jobs/scheduled";
import type { StatementStore } from "@/server/storage/statement-store";

/**
 * Removes a discarded statement's original from R2 (ADR 0007, ADR 0011). The
 * discard action does it at once (SEC-26: discarded bytes no longer count
 * toward the byte quota, so they must not stay in R2 either); the daily
 * purge retries what that missed, seven days after the discard. Rows stay
 * (their imports are history); a later upload of the same bytes revives the
 * row, with the same key, and clears the mark.
 *
 * The row is claimed first (still discarded, not yet purged, locked), the
 * bytes are deleted while the lock is held, and the mark is written in the
 * same transaction. A revival between discovery and purge therefore leaves
 * nothing to claim, and one that arrives meanwhile waits for the lock and
 * uploads after the delete (SEC-13). A failed delete rolls the mark back, so
 * it is retried the next day.
 */
async function purgeClaimed(tx: Tx, store: Pick<StatementStore, "delete">, fileId: string, orgId: string, now: Date): Promise<number> {
  const claimed = await tx.$queryRaw<{ r2_key: string }[]>`
    SELECT f.r2_key FROM public.statement_files f
    WHERE f.id = ${fileId}::uuid AND f.org_id = ${orgId}::uuid AND f.status = 'discarded' AND f.purged_at IS NULL
    FOR UPDATE`;
  const [row] = claimed;
  if (row === undefined) {
    return 0;
  }
  await store.delete(row.r2_key);
  const { count } = await tx.statementFile.updateMany({ where: { id: fileId, orgId }, data: { purgedAt: now } });
  return count;
}

export async function purgeDiscardedFile(db: Db, store: Pick<StatementStore, "delete">, file: DiscardedFile, now: Date): Promise<number> {
  return withUserTx(db, ownerContext(file, "purge_files"), (tx) => purgeClaimed(tx, store, file.file_id, file.org_id, now));
}

/** Right after a manager's discard, as that manager (RLS: managers only). */
export async function purgeDiscardedNow(db: Db, store: Pick<StatementStore, "delete">, member: MemberContext, fileId: string, now = new Date()): Promise<number> {
  return withUserTx(db, member, (tx) => purgeClaimed(tx, store, fileId, member.orgId, now));
}

export const purgeDiscardedFilesTask: ScheduledTask = {
  name: "purge_files",
  async run({ db, env, now }) {
    return forEachOrg("purge_files", await discardedFiles(db), (file) => purgeDiscardedFile(db, env.STATEMENTS, file, now));
  },
};
