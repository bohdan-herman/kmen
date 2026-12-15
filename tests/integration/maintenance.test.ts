import { createHash, randomUUID } from "node:crypto";

import { afterAll, describe, expect, it } from "vitest";

import { rollOverOrganization } from "@/features/book/server/rollover";
import { deleteExpiredInvitations } from "@/features/orgs/server/maintenance";
import { purgeDiscardedFile, purgeDiscardedNow } from "@/features/statements/server/purge";
import { expiredSessionsTask } from "@/server/auth/maintenance";
import type { JobEnv } from "@/server/jobs/env";
import { discardedFiles, jobHealth, orgsNeedingRollover, orgsWithExpiredInvitations } from "@/server/jobs/maintenance";
import { DAILY_MAINTENANCE_CRON } from "@/server/jobs/scheduled";

import { MemoryBucket } from "../support/bindings";
import { memberCtx } from "../support/contexts";
import { setupIsolationWorld } from "../support/isolation";

/**
 * The daily Cron tasks (roadmap M7.2, ADR 0011): discovery as the login role
 * through the definer functions, every write as the organisation's current
 * owner under RLS. The discovery functions see every tenant, so the tests
 * look only at their own organisations; the tasks' per-organisation work is
 * called directly, never the whole task, so no other test file's rows move.
 */

const h = setupIsolationWorld();
const ROLLOVER_DAY = "2027-01-05";
const DAY_MS = 86_400_000;

afterAll(async () => {
  const { orgX, managerX, ownerX } = h.world();
  // Undo the ownership swap if a test failed half-way.
  await h.owner().membership.updateMany({ where: { orgId: orgX, userId: ownerX }, data: { role: "owner" } });
  await h.owner().membership.updateMany({ where: { orgId: orgX, userId: managerX }, data: { role: "manager" } });
});

describe("owner discovery", () => {
  it("names the organisation's current owner, not the person who created it", async () => {
    const { orgX, orgY, ownerX, ownerY, managerX } = h.world();
    const before = await orgsNeedingRollover(h.db(), ROLLOVER_DAY);
    expect(before).toEqual(expect.arrayContaining([{ org_id: orgX, owner_user_id: ownerX }, { org_id: orgY, owner_user_id: ownerY }]));

    // Ownership moves from the founder to the manager.
    await h.owner().membership.updateMany({ where: { orgId: orgX, userId: managerX }, data: { role: "owner" } });
    await h.owner().membership.updateMany({ where: { orgId: orgX, userId: ownerX }, data: { role: "manager" } });
    try {
      const after = await orgsNeedingRollover(h.db(), ROLLOVER_DAY);
      expect(after.filter((org) => org.org_id === orgX)).toEqual([{ org_id: orgX, owner_user_id: managerX }]);
    } finally {
      await h.owner().membership.updateMany({ where: { orgId: orgX, userId: ownerX }, data: { role: "owner" } });
      await h.owner().membership.updateMany({ where: { orgId: orgX, userId: managerX }, data: { role: "manager" } });
    }
  });

  it("lists no organisation whose policies are all inside their period", async () => {
    const { orgX } = h.world();
    const due = await orgsNeedingRollover(h.db(), "2026-12-10");
    expect(due.map((org) => org.org_id)).not.toContain(orgX);
  });

  it("is refused to the request path's role", async () => {
    const { ownerX, orgX } = h.world();
    const outcome = await h.attempt(ownerX, orgX, (tx) => tx.$queryRaw`SELECT * FROM app.maintenance_orgs_needing_rollover(${ROLLOVER_DAY}::date)`);
    expect(outcome.ok).toBe(false);
  });
});

describe("policy roll-over", () => {
  it("moves due policies to their next period with notice dates from the rule in force, once", async () => {
    const { orgX, ownerX } = h.world();
    const { policies } = h.seed();
    const owner = h.owner();
    const due = await owner.policy.findMany({
      where: { orgId: orgX, status: "active", termKind: { not: "fixed" }, endDate: null, currentPeriodEnd: { lt: new Date(ROLLOVER_DAY) } },
      select: { id: true },
    });
    const before = await owner.policy.findUniqueOrThrow({ where: { id: policies.xA } });
    const untouched = await owner.policy.findUniqueOrThrow({ where: { id: policies.y } });

    expect(await rollOverOrganization(h.db(), { org_id: orgX, owner_user_id: ownerX }, ROLLOVER_DAY)).toBe(due.length);

    const after = await owner.policy.findUniqueOrThrow({ where: { id: policies.xA } });
    expect(after.currentPeriodStart.toISOString().slice(0, 10)).toBe("2027-01-02");
    expect(after.currentPeriodEnd.toISOString().slice(0, 10)).toBe("2028-01-01");
    expect(after.version).toBe(before.version + 1);
    if (after.noticeDeadline !== null) {
      expect(after.noticeDeadline.getTime()).toBeLessThan(after.currentPeriodEnd.getTime());
      expect(after.sendByDate?.getTime()).toBeLessThanOrEqual(after.noticeDeadline.getTime());
    }
    expect(await owner.policy.findUniqueOrThrow({ where: { id: policies.y } })).toEqual(untouched);
    expect(await owner.auditEvent.count({ where: { orgId: orgX, action: "policy.rollover" } })).toBe(1);

    expect(await rollOverOrganization(h.db(), { org_id: orgX, owner_user_id: ownerX }, ROLLOVER_DAY)).toBe(0);
  });

  it("writes nothing for an organisation the named owner does not own", async () => {
    const { orgY, ownerX } = h.world();
    const { policies } = h.seed();
    const before = await h.owner().policy.findUniqueOrThrow({ where: { id: policies.y } });
    // RLS hides org Y from a non-member: the call either finds nothing or fails.
    const rolled = await rollOverOrganization(h.db(), { org_id: orgY, owner_user_id: ownerX }, ROLLOVER_DAY).then(
      (count) => count,
      () => 0,
    );
    expect(rolled).toBe(0);
    expect(await h.owner().policy.findUniqueOrThrow({ where: { id: policies.y } })).toEqual(before);
  });
});

describe("discarded files", () => {
  async function discardedFile(orgId: string) {
    const fileId = randomUUID();
    const sha = createHash("sha256").update(fileId).digest("hex");
    const r2Key = `org/${orgId}/statements/${fileId}/${sha}.csv`;
    await h.owner().statementFile.create({
      data: {
        id: fileId,
        orgId,
        insurerId: h.seed().insurers.x,
        period: h.world().periodMonth,
        status: "discarded",
        originalName: "stary.csv",
        fileKind: "csv",
        contentType: "text/csv",
        sizeBytes: 3,
        sha256: sha,
        r2Key,
      },
    });
    return { fileId, r2Key };
  }

  it("keeps a file discarded today out of the purge list (7-day undo window)", async () => {
    const { fileId } = await discardedFile(h.world().orgX);
    expect((await discardedFiles(h.db())).map((file) => file.file_id)).not.toContain(fileId);
  });

  it("deletes the bytes, then marks the row, and does it once", async () => {
    const { orgX, ownerX } = h.world();
    const { fileId, r2Key } = await discardedFile(orgX);
    const bucket = new MemoryBucket();
    await bucket.put(r2Key, "a;b");
    const file = { org_id: orgX, owner_user_id: ownerX, file_id: fileId, r2_key: r2Key };
    const now = new Date();

    expect(await purgeDiscardedFile(h.db(), bucket.asBinding(), file, now)).toBe(1);
    expect(bucket.objects.has(r2Key)).toBe(false);
    expect((await h.owner().statementFile.findUniqueOrThrow({ where: { id: fileId } })).purgedAt).toEqual(now);

    expect(await purgeDiscardedFile(h.db(), bucket.asBinding(), file, new Date())).toBe(0);
  });

  it("purge does not delete a file revived after discovery (SEC-13)", async () => {
    const { orgX, ownerX } = h.world();
    const { fileId, r2Key } = await discardedFile(orgX);
    const discovered = { org_id: orgX, owner_user_id: ownerX, file_id: fileId, r2_key: r2Key };
    // The same bytes are uploaded again after discovery: same row, same key.
    await h.owner().statementFile.update({ where: { id: fileId }, data: { status: "stored" } });
    const bucket = new MemoryBucket();
    await bucket.put(r2Key, "a;b");

    expect(await purgeDiscardedFile(h.db(), bucket.asBinding(), discovered, new Date())).toBe(0);
    expect(bucket.objects.has(r2Key)).toBe(true);
  });

  it("purges a file right after the manager's discard, as that manager, and never a revived one (SEC-26)", async () => {
    const { orgX, managerX } = h.world();
    const manager = memberCtx(managerX, orgX, "manager");
    const { fileId, r2Key } = await discardedFile(orgX);
    const bucket = new MemoryBucket();
    await bucket.put(r2Key, "a;b");
    expect(await purgeDiscardedNow(h.db(), bucket.asBinding(), manager, fileId)).toBe(1);
    expect(bucket.objects.has(r2Key)).toBe(false);
    expect(await purgeDiscardedNow(h.db(), bucket.asBinding(), manager, fileId)).toBe(0);

    const revived = await discardedFile(orgX);
    await h.owner().statementFile.update({ where: { id: revived.fileId }, data: { status: "stored" } });
    await bucket.put(revived.r2Key, "a;b");
    expect(await purgeDiscardedNow(h.db(), bucket.asBinding(), manager, revived.fileId)).toBe(0);
    expect(bucket.objects.has(revived.r2Key)).toBe(true);
    // An advisor cannot purge (statement files are managers' only).
    const other = await discardedFile(orgX);
    await bucket.put(other.r2Key, "a;b");
    expect(await purgeDiscardedNow(h.db(), bucket.asBinding(), memberCtx(h.world().advisorX, orgX, "advisor"), other.fileId)).toBe(0);
    expect(bucket.objects.has(other.r2Key)).toBe(true);
  });

  it("keeps the row unmarked when the delete fails, so the next run retries", async () => {
    const { orgX, ownerX } = h.world();
    const { fileId, r2Key } = await discardedFile(orgX);
    const failing = { delete: () => Promise.reject(new Error("r2 unavailable")) };
    await expect(purgeDiscardedFile(h.db(), failing, { org_id: orgX, owner_user_id: ownerX, file_id: fileId, r2_key: r2Key }, new Date())).rejects.toThrow("r2 unavailable");
    expect((await h.owner().statementFile.findUniqueOrThrow({ where: { id: fileId } })).purgedAt).toBeNull();
  });
});

describe("expired invitations", () => {
  it("deletes unused expired links as the owner and keeps pending and accepted ones", async () => {
    const { orgX, ownerX, outsider } = h.world();
    const owner = h.owner();
    const invite = (expiresAt: Date, acceptedById: string | null = null) =>
      owner.invitation
        .create({
          data: {
            orgId: orgX,
            tokenHash: createHash("sha256").update(randomUUID()).digest("hex"),
            role: "manager",
            createdById: ownerX,
            // invitations_expiry_chk: a link expires after it was created.
            createdAt: new Date(expiresAt.getTime() - 7 * DAY_MS),
            expiresAt,
            acceptedById,
            acceptedAt: acceptedById === null ? null : new Date(expiresAt.getTime() - DAY_MS),
          },
        })
        .then((row) => row.id);
    const now = new Date();
    const expired = await invite(new Date(now.getTime() - DAY_MS));
    const pending = await invite(new Date(now.getTime() + DAY_MS));
    const accepted = await invite(new Date(now.getTime() - DAY_MS), outsider);

    const orgs = await orgsWithExpiredInvitations(h.db(), now);
    expect(orgs.filter((org) => org.org_id === orgX)).toEqual([{ org_id: orgX, owner_user_id: ownerX }]);
    expect(await deleteExpiredInvitations(h.db(), { org_id: orgX, owner_user_id: ownerX }, now)).toBe(1);

    const left = await owner.invitation.findMany({ where: { id: { in: [expired, pending, accepted] } }, select: { id: true } });
    expect(left.map((row) => row.id).toSorted()).toEqual([pending, accepted].toSorted());
  });
});

describe("expired sessions", () => {
  it("deletes expired sessions and verification values only", async () => {
    const { outsider } = h.world();
    const owner = h.owner();
    const now = new Date();
    const session = (expiresAt: Date) => owner.session.create({ data: { userId: outsider, token: randomUUID(), expiresAt } }).then((row) => row.id);
    const expired = await session(new Date(now.getTime() - 1_000));
    const live = await session(new Date(now.getTime() + DAY_MS));
    const verification = await owner.verification.create({ data: { identifier: `test-${randomUUID()}`, value: "x", expiresAt: new Date(now.getTime() - 1_000) } });

    const removed = await expiredSessionsTask.run({ cron: DAILY_MAINTENANCE_CRON, db: h.db(), env: {} as JobEnv, now });
    expect(removed).toBeGreaterThanOrEqual(2);
    expect((await owner.session.findMany({ where: { id: { in: [expired, live] } }, select: { id: true } })).map((row) => row.id)).toEqual([live]);
    expect(await owner.verification.findUnique({ where: { id: verification.id } })).toBeNull();
  });
});

describe("self-check", () => {
  it("counts dead jobs since the given time and jobs without a heartbeat for an hour", async () => {
    const { orgX, ownerX } = h.world();
    const since = new Date(Date.now() - 60_000);
    const before = await jobHealth(h.db(), since);
    await h.owner().jobRun.createMany({
      data: [
        { orgId: orgX, type: "match_import", idempotencyKey: `dead:${randomUUID()}`, status: "dead", actorUserId: ownerX, payload: {}, finishedAt: new Date() },
        { orgId: orgX, type: "match_import", idempotencyKey: `stuck:${randomUUID()}`, status: "running", actorUserId: ownerX, payload: {}, heartbeatAt: new Date(Date.now() - 2 * 3_600_000) },
      ],
    });
    const after = await jobHealth(h.db(), since);
    expect(after.deadJobs - before.deadJobs).toBeGreaterThanOrEqual(1);
    expect(after.stuckJobs - before.stuckJobs).toBeGreaterThanOrEqual(1);
  });
});
