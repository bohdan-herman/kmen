import { randomUUID } from "node:crypto";

import { describeTableIsolation } from "../support/isolation";

describeTableIsolation("statement_imports", {
  rows: (seed) => seed.imports,
  list: async (tx) => (await tx.statementImport.findMany({ select: { id: true } })).map((row) => row.id),
  read: { owner: ["x"], manager: ["x"], advisorA: [], advisorB: [] },
  update: {
    run: async (tx, id) => (await tx.statementImport.updateMany({ where: { id }, data: { encoding: "utf-8" } })).count,
    allowed: { owner: ["x"], manager: ["x"] },
  },
  // Lines, chunks and exceptions of an import cascade with it (discarding an import).
  remove: {
    run: async (tx, id) => (await tx.statementImport.deleteMany({ where: { id } })).count,
    allowed: { owner: ["x"], manager: ["x"] },
  },
  insert: {
    run: (tx, s) =>
      tx.statementImport.create({
        data: {
          orgId: s.orgId,
          insurerId: s.insurerId,
          fileId: s.fileId,
          period: s.periodMonth,
          rulesVersion: 1,
          declaredRowCount: 1,
          declaredChunkCount: 1,
          declaredAmountMinor: 0n,
          idempotencyKey: randomUUID(),
          createdById: s.userId,
        },
      }),
    allowed: ["owner", "manager"],
  },
});
