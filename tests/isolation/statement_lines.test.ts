import { randomUUID } from "node:crypto";

import { sha256Hex } from "../support/fixtures";
import { describeTableIsolation } from "../support/isolation";

const BOTH = ["xA", "xB"] as const;

describeTableIsolation("statement_lines", {
  rows: (seed) => seed.lines,
  list: async (tx) => (await tx.statementLine.findMany({ select: { id: true } })).map((row) => row.id),
  // Advisors see the lines matched to their own book (denormalised advisor_id).
  read: { owner: BOTH, manager: BOTH, advisorA: ["xA"], advisorB: ["xB"] },
  update: {
    run: async (tx, id) => (await tx.statementLine.updateMany({ where: { id }, data: { matchStatus: "matched" } })).count,
    allowed: { owner: BOTH, manager: BOTH },
  },
  remove: {
    run: async (tx, id) => (await tx.statementLine.deleteMany({ where: { id } })).count,
    allowed: { owner: BOTH, manager: BOTH },
  },
  insert: {
    run: (tx, s) =>
      tx.statementLine.create({
        data: {
          orgId: s.orgId,
          importId: s.importId,
          insurerId: s.insurerId,
          period: s.periodMonth,
          lineNo: 99,
          kind: "renewal",
          policyNumberRaw: "X-99",
          policyKey: "X99",
          amountMinor: 1_00n,
          contentHash: sha256Hex(randomUUID()),
          raw: {},
        },
      }),
    allowed: ["owner", "manager"],
  },
});
