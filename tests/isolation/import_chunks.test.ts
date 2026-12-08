import { randomUUID } from "node:crypto";

import { sha256Hex } from "../support/fixtures";
import { describeTableIsolation } from "../support/isolation";

// One chunk per fixture import; the import id stands for the chunk.
describeTableIsolation("import_chunks", {
  rows: (seed) => seed.importChunks,
  list: async (tx) => (await tx.importChunk.findMany({ select: { importId: true } })).map((row) => row.importId),
  read: { owner: ["x"], manager: ["x"], advisorA: [], advisorB: [] },
  // Receipts are immutable: replays are no-ops, never rewrites.
  update: {
    run: async (tx, importId) => (await tx.importChunk.updateMany({ where: { importId }, data: { rowCount: 2 } })).count,
    allowed: {},
  },
  remove: { run: async (tx, importId) => (await tx.importChunk.deleteMany({ where: { importId } })).count, allowed: {} },
  insert: {
    run: (tx, s) =>
      tx.importChunk.create({
        data: { importId: s.importId, chunkIndex: 7, orgId: s.orgId, rowCount: 1, amountMinor: 0n, sha256: sha256Hex(randomUUID()) },
      }),
    allowed: ["owner", "manager"],
  },
});
