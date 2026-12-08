import { randomUUID } from "node:crypto";

import { sha256Hex } from "../support/fixtures";
import { describeTableIsolation } from "../support/isolation";

describeTableIsolation("statement_files", {
  rows: (seed) => seed.statementFiles,
  list: async (tx) => (await tx.statementFile.findMany({ select: { id: true } })).map((row) => row.id),
  // Raw statements hold every advisor's commissions: managers only.
  read: { owner: ["x"], manager: ["x"], advisorA: [], advisorB: [] },
  update: {
    run: async (tx, id) => (await tx.statementFile.updateMany({ where: { id }, data: { status: "stored" } })).count,
    allowed: { owner: ["x"], manager: ["x"] },
  },
  remove: {
    run: async (tx, id) => (await tx.statementFile.deleteMany({ where: { id } })).count,
    allowed: { owner: ["x"], manager: ["x"] },
    referenced: true,
  },
  insert: {
    run: (tx, s) => {
      const sha256 = sha256Hex(randomUUID());
      return tx.statementFile.create({
        data: {
          orgId: s.orgId,
          insurerId: s.insurerId,
          period: s.periodMonth,
          originalName: "novy.csv",
          fileKind: "csv",
          contentType: "text/csv",
          sizeBytes: 1,
          sha256,
          r2Key: `org/${s.orgId}/statements/${sha256}.csv`,
        },
      });
    },
    allowed: ["owner", "manager"],
  },
});
