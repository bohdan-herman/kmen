import { randomUUID } from "node:crypto";

import { describe, expect, it } from "vitest";

import { createSandbox, deleteExpiredSandbox, seedProgress } from "@/features/demo/server/sandbox";
import { expiredSandboxes } from "@/server/jobs/maintenance";
import { sweepOrphanedOrgFiles } from "@/server/storage/org-files";

import { FakeQueue, MemoryBucket } from "../support/bindings";
import { memberCtx, userCtx } from "../support/contexts";
import { sqlStateOf } from "../support/errors";
import { setupIsolationWorld } from "../support/isolation";

/**
 * Personal sandboxes (US-04, roadmap M7.3, T-AUTH-02): created by any
 * signed-in user up to 25 live ones across all tenants, seeded by the demo
 * job, deleted after 7 days by the nightly task, their files by the
 * orphaned-files sweep. This is the only test file that creates live
 * sandboxes, so the cap's count cannot race another file.
 */

const h = setupIsolationWorld();
const NOW = new Date("2026-12-10T09:00:00Z");

async function fillToCap(createdById: string): Promise<void> {
  const owner = h.owner();
  const live = await owner.organization.count({ where: { kind: "sandbox", expiresAt: { gt: new Date() } } });
  await owner.organization.createMany({
    data: Array.from({ length: Math.max(0, 25 - live) }, (_, i) => ({ name: `Sandbox ${i}`, kind: "sandbox" as const, createdById, expiresAt: new Date(Date.now() + 86_400_000) })),
  });
}

describe("creating a sandbox", () => {
  it("creates a 7-day sandbox owned by the user and queues the seed for last month", async () => {
    const { outsider } = h.world();
    const queue = new FakeQueue();
    const result = await createSandbox(h.db(), userCtx(outsider), queue.asBinding(), NOW);
    if (!result.ok) {
      throw new Error(`createSandbox failed: ${result.code}`);
    }
    const { orgId } = result.value;
    try {
      const org = await h.owner().organization.findUniqueOrThrow({ where: { id: orgId }, include: { memberships: true } });
      expect(org.kind).toBe("sandbox");
      expect(org.expiresAt?.getTime()).toBeGreaterThan(Date.now() + 6 * 86_400_000);
      expect(org.memberships.map((row) => [row.userId, row.role])).toEqual([[outsider, "owner"]]);
      expect(queue.sent).toEqual([expect.objectContaining({ type: "seed_sandbox", orgId })]);
      const job = await h.owner().jobRun.findFirstOrThrow({ where: { orgId, type: "seed_sandbox" } });
      expect(job.idempotencyKey).toBe(`seed:${orgId}:2026-11:book`);

      // The overview shows the seed's progress to the owner, step 1 of 15 until the job reports.
      expect(await seedProgress(h.db(), memberCtx(outsider, orgId, "owner", { orgKind: "sandbox" }))).toEqual({ state: "running", step: 1, of: 6 });
      await h.owner().jobRun.update({ where: { id: job.id }, data: { status: "running", progress: { step: 3, of: 6 } } });
      expect(await seedProgress(h.db(), memberCtx(outsider, orgId, "owner", { orgKind: "sandbox" }))).toEqual({ state: "running", step: 3, of: 6 });
      await h.owner().jobRun.update({ where: { id: job.id }, data: { status: "dead" } });
      expect(await seedProgress(h.db(), memberCtx(outsider, orgId, "owner", { orgKind: "sandbox" }))).toEqual({ state: "failed" });
    } finally {
      await h.owner().organization.deleteMany({ where: { id: orgId } });
    }
  });

  it("reports no progress once the seed's last stage succeeded, and none to advisors", async () => {
    const { ownerX, advisorX, orgX } = h.world();
    await h.owner().jobRun.create({
      data: { orgId: orgX, type: "seed_sandbox", idempotencyKey: `seed:${orgX}:2026-11:close`, status: "succeeded", actorUserId: ownerX, payload: { stage: "close", anchor: "2026-11" } },
    });
    expect(await seedProgress(h.db(), memberCtx(ownerX, orgX, "owner"))).toBeNull();
    expect(await seedProgress(h.db(), memberCtx(advisorX, orgX, "advisor"))).toBeNull();
  });

  it("caps live sandboxes at 25 across all tenants, in SQL and for the action", async () => {
    // Other users' sandboxes fill the cap; the outsider has none of their own (one per user, SEC-02).
    const { outsider, ownerY } = h.world();
    await fillToCap(ownerY);
    try {
      const outcome = await h.attempt(outsider, null, (tx) => tx.$queryRaw`SELECT app.create_organization(${"Ukázka"}, 'sandbox')`);
      expect(!outcome.ok && sqlStateOf(outcome.error)).toBe("53400");
      const queue = new FakeQueue();
      expect(await createSandbox(h.db(), userCtx(outsider), queue.asBinding(), NOW)).toEqual({ ok: false, code: "SANDBOX_CAP" });
      expect(queue.sent).toEqual([]);
    } finally {
      await h.owner().organization.deleteMany({ where: { createdById: ownerY, kind: "sandbox" } });
    }
  });

  it("a user has at most one live sandbox (SEC-02), in SQL and for the action", async () => {
    const { outsider } = h.world();
    const queue = new FakeQueue();
    const first = await createSandbox(h.db(), userCtx(outsider), queue.asBinding(), NOW);
    try {
      expect(first.ok).toBe(true);
      expect(await createSandbox(h.db(), userCtx(outsider), queue.asBinding(), NOW)).toEqual({ ok: false, code: "SANDBOX_EXISTS" });
      const outcome = await h.attempt(outsider, null, (tx) => tx.$queryRaw`SELECT app.create_organization(${"Ukázka"}, 'sandbox')`);
      expect(!outcome.ok && sqlStateOf(outcome.error)).toBe("53400");
      expect(queue.sent).toHaveLength(1);
      // An expired sandbox no longer counts: the user may load a new one.
      await h.owner().organization.updateMany({ where: { createdById: outsider, kind: "sandbox" }, data: { expiresAt: new Date(Date.now() - 1_000) } });
      const again = await createSandbox(h.db(), userCtx(outsider), queue.asBinding(), NOW);
      expect(again.ok).toBe(true);
    } finally {
      await h.owner().organization.deleteMany({ where: { createdById: outsider, kind: "sandbox" } });
    }
  });

  it("a user creates at most three sandboxes a day, deleting them in between does not help (SEC-27)", async () => {
    const { outsider } = h.world();
    await h.owner().profile.update({ where: { id: outsider }, data: { sandboxDay: null, sandboxesOnDay: 0 } });
    const queue = new FakeQueue();
    try {
      for (let index = 0; index < 3; index += 1) {
        expect((await createSandbox(h.db(), userCtx(outsider), queue.asBinding(), NOW)).ok).toBe(true);
        await h.owner().organization.deleteMany({ where: { createdById: outsider, kind: "sandbox" } });
      }
      expect(await createSandbox(h.db(), userCtx(outsider), queue.asBinding(), NOW)).toEqual({ ok: false, code: "SANDBOX_DAILY" });
      expect(queue.sent).toHaveLength(3);
      // The refusal does not count; the next Prague day starts again.
      expect(await h.owner().profile.findUniqueOrThrow({ where: { id: outsider }, select: { sandboxesOnDay: true } })).toEqual({ sandboxesOnDay: 3 });
      await h.owner().profile.update({ where: { id: outsider }, data: { sandboxDay: new Date("2026-01-01T00:00:00Z") } });
      expect((await createSandbox(h.db(), userCtx(outsider), queue.asBinding(), NOW)).ok).toBe(true);
    } finally {
      await h.owner().organization.deleteMany({ where: { createdById: outsider, kind: "sandbox" } });
    }
  });
});

describe("expiry and file clean-up", () => {
  it("deletes an expired sandbox as its owner, then the sweep removes its files and only those", async () => {
    const { outsider, orgX, orgY } = h.world();
    const owner = h.owner();
    const sandbox = await owner.organization.create({ data: { name: "Stará ukázka", kind: "sandbox", createdById: outsider, expiresAt: new Date(Date.now() - 1_000) } });
    await owner.membership.create({ data: { orgId: sandbox.id, userId: outsider, role: "owner" } });
    const now = new Date();

    const due = await expiredSandboxes(h.db(), now);
    expect(due.filter((org) => org.org_id === sandbox.id)).toEqual([{ org_id: sandbox.id, owner_user_id: outsider }]);
    expect(due.map((org) => org.org_id)).not.toContain(orgX);

    // Not yet expired at an earlier moment: nothing happens.
    expect(await deleteExpiredSandbox(h.db(), { org_id: sandbox.id, owner_user_id: outsider }, new Date(now.getTime() - 60_000))).toBe(0);
    expect(await deleteExpiredSandbox(h.db(), { org_id: sandbox.id, owner_user_id: outsider }, now)).toBe(1);
    expect(await owner.organization.findUnique({ where: { id: sandbox.id } })).toBeNull();

    const bucket = new MemoryBucket();
    const gone = [`org/${sandbox.id}/statements/${randomUUID()}/a.csv`, `org/${sandbox.id}/statements/${randomUUID()}/b.xlsx`];
    const kept = [`org/${orgX}/statements/${randomUUID()}/c.csv`, `org/${orgY}/statements/${randomUUID()}/d.csv`, "org/not-an-id/e.csv", "other/f.csv",
      // A live organisation's id in upper case never matches Postgres's spelling; it is left alone (SEC-05).
      `org/${orgX.toUpperCase()}/statements/${randomUUID()}/g.csv`];
    for (const key of [...gone, ...kept]) {
      await bucket.put(key, "x");
    }
    expect(await sweepOrphanedOrgFiles(h.db(), bucket.asBinding())).toBe(1);
    expect([...bucket.objects.keys()].toSorted()).toEqual(kept.toSorted());
  });

  it("never deletes a sandbox for someone who does not own it", async () => {
    const { outsider, ownerX } = h.world();
    const owner = h.owner();
    const sandbox = await owner.organization.create({ data: { name: "Cizí ukázka", kind: "sandbox", createdById: outsider, expiresAt: new Date(Date.now() - 1_000) } });
    await owner.membership.create({ data: { orgId: sandbox.id, userId: outsider, role: "owner" } });
    try {
      const deleted = await deleteExpiredSandbox(h.db(), { org_id: sandbox.id, owner_user_id: ownerX }, new Date()).then(
        (count) => count,
        () => 0,
      );
      expect(deleted).toBe(0);
      expect(await owner.organization.findUnique({ where: { id: sandbox.id } })).not.toBeNull();
    } finally {
      await owner.organization.deleteMany({ where: { id: sandbox.id } });
    }
  });
});
