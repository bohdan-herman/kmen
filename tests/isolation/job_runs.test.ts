import { randomUUID } from "node:crypto";

import { describeTableIsolation } from "../support/isolation";

const BOTH = ["xOwner", "xA"] as const;

describeTableIsolation("job_runs", {
  rows: (seed) => seed.jobRuns,
  list: async (tx) => (await tx.jobRun.findMany({ select: { id: true } })).map((row) => row.id),
  // Jobs run as their actor: managers see all, everyone else their own.
  read: { owner: BOTH, manager: BOTH, advisorA: ["xA"], advisorB: [] },
  update: {
    run: async (tx, id) => (await tx.jobRun.updateMany({ where: { id }, data: { attempts: 1 } })).count,
    allowed: { owner: BOTH, manager: BOTH, advisorA: ["xA"] },
  },
  remove: { run: async (tx, id) => (await tx.jobRun.deleteMany({ where: { id } })).count, allowed: {} },
  insert: {
    run: (tx, s) =>
      tx.jobRun.create({
        data: { orgId: s.orgId, type: "match_import", idempotencyKey: `test:${randomUUID()}`, actorUserId: s.userId, payload: {} },
      }),
    allowed: ["owner", "manager", "advisorA", "advisorB"],
  },
});
