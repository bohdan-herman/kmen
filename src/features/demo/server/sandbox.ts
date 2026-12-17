import "server-only";

import { isDemoProfile } from "@/features/orgs/server/organizations";
import type { MemberContext, UserContext } from "@/server/auth/context";
import type { Db } from "@/server/db/create";
import { JOB_TX_LIMITS, withUserTx } from "@/server/db/tx";
import { expectedDbError, fail, ok, type Result } from "@/server/errors";
import { expiredSandboxes, type OwnedOrg, ownerContext } from "@/server/jobs/maintenance";
import { jobProgressSchema } from "@/server/jobs/messages";
import { type JobQueue, sendJob } from "@/server/jobs/producer";
import { forEachOrg, type ScheduledTask } from "@/server/jobs/scheduled";
import { log } from "@/server/log";

import { seedSandboxPayloadSchema } from "../schemas";
import { demoAnchor } from "../seed/demo";
import { demoSizeOf, queueDemoSeed, seedStages } from "./jobs";

/**
 * Personal sandboxes (US-04, roadmap M7.3): a signed-in user loads the demo
 * brokerage into a new organisation of their own, kind `sandbox`. At most 25
 * exist at once across all users (`app.create_organization` counts them
 * under an advisory lock, T-AUTH-02) and each is deleted after 7 days by the
 * nightly task below; its files follow with the orphaned-files sweep.
 */

export const SANDBOX_NAME = "Javor & Partneři (ukázka)";

export async function createSandbox(db: Db, user: UserContext, queue: JobQueue, now = new Date()): Promise<Result<{ orgId: string }>> {
  try {
    const orgId = await withUserTx(db, { ...user, orgId: null }, async (tx) => {
      if (await isDemoProfile(tx, user.userId)) {
        return "DEMO_LOCKED" as const;
      }
      const [row] = await tx.$queryRaw<{ id: string }[]>`SELECT app.create_organization(${SANDBOX_NAME}, 'sandbox'::public.org_kind) AS id`;
      return row?.id;
    });
    if (orgId === "DEMO_LOCKED") {
      return fail("DEMO_LOCKED");
    }
    if (orgId === undefined) {
      throw new Error("app.create_organization returned no id");
    }
    const ctx = { ...user, orgId };
    const queued = await withUserTx(db, ctx, (tx) => queueDemoSeed(tx, ctx, demoAnchor(now)));
    await sendJob(queue, queued.message);
    log.info("sandbox.created", { userId: user.userId, orgId, requestId: user.requestId });
    return ok({ orgId });
  } catch (error) {
    const code = expectedDbError(error);
    if (code === undefined) {
      throw error;
    }
    return fail(code);
  }
}

export type SeedProgressDto = { state: "running"; step: number; of: number } | { state: "failed" };

/**
 * How far the seed job of this organisation is (04-screens §2 "Sandbox being
 * created"), or null when there is none or it finished. Read by managers
 * (RLS on `job_runs`); the stages are recorded one row each.
 */
export async function seedProgress(db: Db, member: MemberContext): Promise<SeedProgressDto | null> {
  if (member.role === "advisor") {
    return null;
  }
  const stages = seedStages(demoSizeOf(member.orgKind));
  const runs = await withUserTx(db, member, (tx) =>
    tx.jobRun.findMany({
      where: { orgId: member.orgId, type: "seed_sandbox" },
      select: { status: true, payload: true, progress: true },
      orderBy: { createdAt: "desc" },
      take: stages + 1,
    }),
  );
  if (runs.length === 0) {
    return null;
  }
  if (runs.some((run) => run.status === "dead")) {
    return { state: "failed" };
  }
  const closed = runs.some((run) => run.status === "succeeded" && seedSandboxPayloadSchema.safeParse(run.payload).data?.stage === "close");
  if (closed) {
    return null;
  }
  const steps = runs.map((run) => jobProgressSchema.safeParse(run.progress).data?.step ?? 0);
  return { state: "running", step: Math.max(1, ...steps), of: stages };
}

/** Deletes a sandbox past its 7 days as its owner, under RLS; its files go with the orphaned-files sweep. */
export async function deleteExpiredSandbox(db: Db, org: OwnedOrg, now: Date): Promise<number> {
  const { count } = await withUserTx(
    db,
    ownerContext(org, "expired_sandboxes"),
    (tx) => tx.organization.deleteMany({ where: { id: org.org_id, kind: "sandbox", expiresAt: { lt: now } } }),
    JOB_TX_LIMITS,
  );
  return count;
}

/** Nightly (`30 1 * * *`), before the orphaned-files sweep. */
export const expiredSandboxesTask: ScheduledTask = {
  name: "expired_sandboxes",
  async run({ db, now }) {
    return forEachOrg("expired_sandboxes", await expiredSandboxes(db, now), (org) => deleteExpiredSandbox(db, org, now));
  },
};
