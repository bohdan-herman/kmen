import { randomUUID } from "node:crypto";

import { describe, expect, it } from "vitest";

import { isPermissionDenied } from "../support/errors";
import { describeTableIsolation, setupIsolationWorld } from "../support/isolation";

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
    // Every job is started by an owner or a manager (SEC-08 follow-up).
    allowed: ["owner", "manager"],
  },
});

const h = setupIsolationWorld();

describe("job_runs — an actor cannot hand a job to someone else (SEC-08)", () => {
  it("refuses an advisor changing the actor of their own job in SQL", async () => {
    const { advisorX, advisorBX, orgX } = h.world();
    const outcome = await h.attempt(advisorX, orgX, (tx) => tx.jobRun.updateMany({ where: { id: h.seed().jobRuns.xA }, data: { actorUserId: advisorBX } }));
    expect(outcome.ok === false && isPermissionDenied(outcome.error)).toBe(true);
  });
});

describe("job_runs — the owning columns of a job are fixed for its actor (SEC-08)", () => {
  it("refuses an advisor retargeting their own job (type, subject, idempotency key) in SQL, which RLS alone allows", async () => {
    const { advisorX, orgX } = h.world();
    for (const data of [{ type: "seed_sandbox" as const }, { subjectId: orgX }, { idempotencyKey: "test:retargeted" }]) {
      const outcome = await h.attempt(advisorX, orgX, (tx) => tx.jobRun.updateMany({ where: { id: h.seed().jobRuns.xA }, data }));
      expect(outcome.ok === false && isPermissionDenied(outcome.error)).toBe(true);
    }
  });
});
