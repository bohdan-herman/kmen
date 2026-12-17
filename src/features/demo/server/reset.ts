import "server-only";

import { hashPassword } from "better-auth/crypto";

import type { Db } from "@/server/db/create";
import { withUserTx } from "@/server/db/tx";
import { log } from "@/server/log";
import { type JobQueue, sendJob } from "@/server/jobs/producer";
import type { ScheduledTask } from "@/server/jobs/scheduled";
import { DEMO_ACCOUNTS, DEMO_ORG_NAME, type DemoAccountKind } from "@/shared/demo-accounts";

import { demoAnchor } from "../seed/demo";
import { queueDemoSeed } from "./jobs";

/**
 * The nightly reset of the shared demo (US-03, ADR 0019, `30 1 * * *`):
 * the two demo accounts get the configured password, `app.demo_reset()`
 * replaces the demo organisation with an empty one, and the seed job builds
 * the brokerage again as the demo manager — the same job a sandbox uses, with
 * last month as the waiting month. Whatever visitors changed is gone; on the
 * 1st the demo moves forward by a month.
 */

/** Deleting yesterday's demo cascades through ~90,000 rows; the login role's 5 s limit is too short. */
const RESET_STATEMENT_TIMEOUT = "50s";
const RESET_TX_TIMEOUT_MS = 55_000;

/** Creates the account if needed and sets its password (the login role owns schema `auth`, ADR 0006). */
export async function ensureDemoAccount(db: Db, kind: DemoAccountKind, passwordHash: string): Promise<string> {
  const { email, name } = DEMO_ACCOUNTS[kind];
  const user = await db.user.upsert({ where: { email }, create: { name, email, emailVerified: true }, update: {}, select: { id: true } });
  const account = await db.account.findFirst({ where: { userId: user.id, providerId: "credential" }, select: { id: true } });
  if (account === null) {
    await db.account.create({ data: { userId: user.id, accountId: user.id, providerId: "credential", password: passwordHash }, select: { id: true } });
  } else {
    await db.account.update({ where: { id: account.id }, data: { password: passwordHash }, select: { id: true } });
  }
  return user.id;
}

export async function resetDemo(db: Db, queue: JobQueue, password: string, now: Date): Promise<string> {
  const passwordHash = await hashPassword(password);
  const managerId = await ensureDemoAccount(db, "manager", passwordHash);
  const advisorId = await ensureDemoAccount(db, "advisor", passwordHash);
  // Yesterday's visitors are signed out with yesterday's demo (SEC-04).
  await db.session.deleteMany({ where: { userId: { in: [managerId, advisorId] } } });
  const orgId = await db.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT set_config('statement_timeout', ${RESET_STATEMENT_TIMEOUT}, true)`;
      const [row] = await tx.$queryRaw<{ id: string }[]>`
        SELECT app.demo_reset(${managerId}::uuid, ${advisorId}::uuid, ${DEMO_ORG_NAME}, ${DEMO_ACCOUNTS.manager.name}, ${DEMO_ACCOUNTS.advisor.name}) AS id`;
      return row?.id;
    },
    { maxWait: 2_000, timeout: RESET_TX_TIMEOUT_MS },
  );
  if (orgId === undefined) {
    throw new Error("app.demo_reset returned no id");
  }
  const ctx = { userId: managerId, orgId, requestId: "cron:demo_reset" };
  const queued = await withUserTx(db, ctx, (tx) => queueDemoSeed(tx, ctx, demoAnchor(now)));
  await sendJob(queue, queued.message);
  return orgId;
}

export const demoResetTask: ScheduledTask = {
  name: "demo_reset",
  async run({ db, env, now, cron }) {
    if (env.DEMO_ACCOUNT_PASSWORD === undefined) {
      log.warn("cron.demo_reset.skipped", { cron, code: "no_demo_password" });
      return 0;
    }
    const orgId = await resetDemo(db, env.JOBS, env.DEMO_ACCOUNT_PASSWORD, now);
    log.info("cron.demo_reset.queued", { cron, orgId });
    return 1;
  },
};
