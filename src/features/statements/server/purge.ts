import "server-only";

import type { Db } from "@/server/db/create";
import { withUserTx } from "@/server/db/tx";
import { type DiscardedFile, discardedFiles, ownerContext } from "@/server/jobs/maintenance";
import { forEachOrg, type ScheduledTask } from "@/server/jobs/scheduled";
import type { StatementStore } from "@/server/storage/statement-store";

/**
 * Daily purge of discarded statement files (ADR 0007, ADR 0011): seven days
 * after a manager discarded a file, its original leaves R2. Rows stay (their
 * imports are history); a later upload of the same bytes revives the row,
 * with the same key, and clears the mark.
 *
 * The row is claimed first (still discarded, not yet purged, locked), the
 * bytes are deleted while the lock is held, and the mark is written in the
 * same transaction. A revival between discovery and purge therefore leaves
 * nothing to claim, and one that arrives meanwhile waits for the lock and
 * uploads after the delete (SEC-13). A failed delete rolls the mark back, so
 * it is retried the next day.
 */
export async function purgeDiscardedFile(db: Db, store: Pick<StatementStore, "delete">, file: DiscardedFile, now: Date): Promise<number> {
  return withUserTx(db, ownerContext(file, "purge_files"), async (tx) => {
    const claimed = await tx.$queryRaw<{ r2_key: string }[]>`
      SELECT f.r2_key FROM public.statement_files f
      WHERE f.id = ${file.file_id}::uuid AND f.org_id = ${file.org_id}::uuid AND f.status = 'discarded' AND f.purged_at IS NULL
      FOR UPDATE`;
    const [row] = claimed;
    if (row === undefined) {
      return 0;
    }
    await store.delete(row.r2_key);
    const { count } = await tx.statementFile.updateMany({ where: { id: file.file_id, orgId: file.org_id }, data: { purgedAt: now } });
    return count;
  });
}

export const purgeDiscardedFilesTask: ScheduledTask = {
  name: "purge_files",
  async run({ db, env, now }) {
    return forEachOrg("purge_files", await discardedFiles(db), (file) => purgeDiscardedFile(db, env.STATEMENTS, file, now));
  },
};
