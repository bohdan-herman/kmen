import "server-only";

import type { Db } from "@/server/db/create";
import { withUserTx } from "@/server/db/tx";
import { type DiscardedFile, discardedFiles, ownerContext } from "@/server/jobs/maintenance";
import { forEachOrg, type ScheduledTask } from "@/server/jobs/scheduled";
import type { StatementStore } from "@/server/storage/statement-store";

/**
 * Daily purge of discarded statement files (ADR 0007, ADR 0011): seven days
 * after a manager discarded a file, its original leaves R2. The bytes go
 * first and the row is marked after, so a failed delete is retried the next
 * day and no object is ever left without a row that points at it. Rows stay
 * (their imports are history); a later upload of the same bytes revives the
 * row and clears the mark.
 */
export async function purgeDiscardedFile(db: Db, store: Pick<StatementStore, "delete">, file: DiscardedFile, now: Date): Promise<number> {
  await store.delete(file.r2_key);
  const { count } = await withUserTx(db, ownerContext(file, "purge_files"), (tx) =>
    tx.statementFile.updateMany({ where: { id: file.file_id, orgId: file.org_id, status: "discarded", purgedAt: null }, data: { purgedAt: now } }),
  );
  return count;
}

export const purgeDiscardedFilesTask: ScheduledTask = {
  name: "purge_files",
  async run({ db, env, now }) {
    return forEachOrg("purge_files", await discardedFiles(db), (file) => purgeDiscardedFile(db, env.STATEMENTS, file, now));
  },
};
