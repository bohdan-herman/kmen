import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { insertBook } from "@/features/demo/server/book";
import { todayInPrague } from "@/shared/calendar-day";
import { runSeedSandboxJob } from "@/features/demo/server/jobs";
import { importDemoStatement } from "@/features/demo/server/statements";
import { DEMO_SEED } from "@/features/demo/seed/brokerage";
import { buildDemo, type Demo, statementLinesFor } from "@/features/demo/seed/demo";
import { INSURERS } from "@/features/demo/seed/insurers";
import { renderStatement } from "@/features/demo/seed/statements";
import { matchImport } from "@/features/matching/server/match-import";
import type { Db } from "@/server/db/client";
import type { PrismaClient } from "@/server/db/generated/client";
import { JOB_TX_LIMITS, withUserTx } from "@/server/db/tx";
import type { JobEnv } from "@/server/jobs/env";
import { jobMessageSchema } from "@/server/jobs/messages";

import { FakeQueue, MemoryBucket } from "../support/bindings";
import { memberCtx } from "../support/contexts";
import { createAppDb, createOwnerDb } from "../support/db";

/**
 * The demo brokerage through the real services (roadmap M3.7): the book,
 * two history months and the waiting month imported and matched must give
 * exactly the manifest's numbers (docs/04 §3), and "make it a rule" must
 * take 247 open exceptions to 107. The organisation is a sandbox, so the
 * seed job builds the reduced brokerage of docs/04 §5 — the same anomalies
 * on a smaller book — and so does this test.
 */

const ANCHOR = "2026-11";
let owner: PrismaClient;
let app: Db;
let userId: string;
let orgId: string;
let demo: Demo;
const bucket = new MemoryBucket();

function member() {
  return memberCtx(userId, orgId, "owner", { orgKind: "sandbox" });
}

async function insurerOf(code: string) {
  const insurer = await owner.insurer.findFirstOrThrow({
    where: { orgId, shortCode: code },
    select: { id: true, mappingTemplates: { where: { isDefault: true }, select: { id: true, spec: true } } },
  });
  const template = insurer.mappingTemplates[0];
  if (template === undefined) throw new Error(`no template for ${code}`);
  return { insurerId: insurer.id, templateId: template.id, spec: template.spec };
}

/** Imports and matches every insurer's statement of `month`, oldest import first. */
async function importMonth(month: string): Promise<void> {
  for (const { code } of INSURERS) {
    const fixture = renderStatement(code, month, statementLinesFor(demo, code, month));
    const message = jobMessageSchema.parse(await importDemoStatement(app, bucket.asBinding(), member(), await insurerOf(code), month, fixture));
    const job = await owner.jobRun.findUniqueOrThrow({ where: { id: message.jobId }, select: { subjectId: true } });
    await withUserTx(app, member(), (tx) => matchImport(tx, orgId, job.subjectId ?? "", () => Promise.resolve()), JOB_TX_LIMITS);
  }
}

async function openExceptions(month: string) {
  return owner.exception.findMany({ where: { orgId, period: new Date(`${month}-01T00:00:00Z`), status: "open" }, select: { kind: true, groupKey: true, expectedAmountMinor: true } });
}

async function matchedLines(month: string): Promise<{ total: number; matched: number }> {
  const period = new Date(`${month}-01T00:00:00Z`);
  const [total, matched] = await Promise.all([
    owner.statementLine.count({ where: { orgId, period } }),
    owner.statementLine.count({ where: { orgId, period, matchStatus: "matched" } }),
  ]);
  return { total, matched };
}

beforeAll(async () => {
  owner = createOwnerDb();
  app = createAppDb();
  const user = await owner.user.create({ data: { name: "Test demo", email: `demo-${randomUUID()}@example.com` } });
  userId = user.id;
  const org = await owner.organization.create({ data: { name: "Demo test", kind: "sandbox", createdById: userId } });
  orgId = org.id;
  await owner.membership.create({ data: { orgId, userId, role: "owner" } });
  demo = buildDemo({ seed: DEMO_SEED, size: "sandbox", anchor: ANCHOR, zdpzCapMonths: 60 });
}, 120_000);

afterAll(async () => {
  if (typeof orgId === "string") {
    await owner.organization.deleteMany({ where: { id: orgId } });
    await owner.user.deleteMany({ where: { id: userId } });
  }
  await Promise.all([owner.$disconnect(), app.$disconnect()]);
});

describe("demo seed", () => {
  it("writes the book once", async () => {
    expect(await withUserTx(app, member(), (tx) => insertBook(tx, member(), demo.book), JOB_TX_LIMITS)).toBe(true);
    expect(await withUserTx(app, member(), (tx) => insertBook(tx, member(), demo.book), JOB_TX_LIMITS)).toBe(false);
    expect(await owner.policy.count({ where: { orgId } })).toBe(demo.book.policies.length);
    expect(await owner.client.count({ where: { orgId } })).toBe(demo.book.clients.length);
    expect(await owner.policy.count({ where: { orgId, status: "active", noticeDeadline: null } })).toBe(0);
  }, 120_000);

  it("marks seven of every eight renewal notices whose send-by date has passed as done (R2)", async () => {
    const today = todayInPrague();
    const past = await owner.policy.count({ where: { orgId, status: "active", sendByDate: { lt: new Date(`${today}T00:00:00Z`) } } });
    const done = await owner.deadlineAction.findMany({ where: { orgId, kind: "renewal_notice" }, select: { status: true, dueOn: true, completedAt: true } });
    expect(past).toBeGreaterThan(4);
    expect(done).toHaveLength(past - Math.floor(past / 8));
    expect(done.every((action) => action.status === "done" && action.dueOn.toISOString().slice(0, 10) < today && action.completedAt?.getTime() === action.dueOn.getTime())).toBe(true);
  });

  it("imports clean history months without a single exception", async () => {
    for (const month of [demo.book.history[0] ?? "", demo.book.history.at(-1) ?? ""]) {
      await importMonth(month);
      expect(await openExceptions(month)).toEqual([]);
      const lines = await matchedLines(month);
      expect(lines.matched).toBe(lines.total);
    }
  }, 600_000);

  it("gives the waiting month the manifest's numbers", async () => {
    await importMonth(ANCHOR);
    const open = await openExceptions(ANCHOR);
    expect(open).toHaveLength(247);
    expect(new Set(open.map((exception) => exception.groupKey)).size).toBe(7);
    const missing = open.filter((exception) => exception.kind === "missing_payment");
    expect(missing).toHaveLength(37);
    expect(missing.reduce((sum, exception) => sum + (exception.expectedAmountMinor ?? 0n), 0n)).toBe(4_120_000n);
    const counts = Object.fromEntries(["unknown_policy", "suggested_match", "amount_mismatch", "unexpected_clawback", "duplicate_line"].map((kind) => [kind, open.filter((exception) => exception.kind === kind).length]));
    expect(counts).toEqual({ unknown_policy: 155, suggested_match: 10, amount_mismatch: 25, unexpected_clawback: 8, duplicate_line: 12 });
    expect(await matchedLines(ANCHOR)).toEqual({ total: demo.manifest.waiting.lines, matched: demo.manifest.waiting.matched });
  }, 600_000);

  it("re-matching the waiting month changes nothing", async () => {
    const before = await openExceptions(ANCHOR);
    const imports = await owner.statementImport.findMany({ where: { orgId, period: new Date(`${ANCHOR}-01T00:00:00Z`) }, select: { id: true } });
    for (const item of imports) {
      await withUserTx(app, member(), (tx) => matchImport(tx, orgId, item.id, () => Promise.resolve()), JOB_TX_LIMITS);
    }
    expect((await openExceptions(ANCHOR)).length).toBe(before.length);
  }, 300_000);

  it("takes 247 open exceptions to 107 with the LP- rule", async () => {
    const lipova = await insurerOf("LIP");
    await owner.normalizationRule.create({ data: { orgId, insurerId: lipova.insurerId, position: 1, op: "strip_prefix", arg: "LP-", createdById: userId } });
    await owner.insurer.update({ where: { id: lipova.insurerId }, data: { rulesVersion: { increment: 1 } } });
    const imports = await owner.statementImport.findMany({ where: { orgId, insurerId: lipova.insurerId, period: new Date(`${ANCHOR}-01T00:00:00Z`) }, select: { id: true } });
    for (const item of imports) {
      await withUserTx(app, member(), (tx) => matchImport(tx, orgId, item.id, () => Promise.resolve()), JOB_TX_LIMITS);
    }
    const open = await openExceptions(ANCHOR);
    expect(open).toHaveLength(107);
    expect(new Set(open.map((exception) => exception.groupKey)).size).toBe(6);
    expect(await matchedLines(ANCHOR)).toEqual({ total: demo.manifest.waiting.lines, matched: demo.manifest.afterRule.matched });
  }, 300_000);

  it("stores the waiting month as eleven sample files and queues the next stage after the book", async () => {
    const queue = new FakeQueue();
    const env = { JOBS: queue.asBinding(), STATEMENTS: bucket.asBinding() } as unknown as JobEnv;
    const run = (payload: unknown) =>
      runSeedSandboxJob({ jobId: randomUUID(), type: "seed_sandbox", payload, ctx: { userId, orgId, requestId: "test" }, db: app, env, progress: () => Promise.resolve() });

    await run({ stage: "waiting", anchor: ANCHOR });
    expect(await owner.statementFile.count({ where: { orgId, period: new Date(`${ANCHOR}-01T00:00:00Z`), isSample: true } })).toBe(11);
    // The waiting month is followed by closing the history.
    expect(await owner.jobRun.findFirst({ where: { orgId, idempotencyKey: `seed:${orgId}:${ANCHOR}:close` } })).toMatchObject({ type: "seed_sandbox", status: "queued" });
    expect(queue.sent).toHaveLength(1);

    // A redelivered book stage seeds nothing and queues the first history month.
    await run({ stage: "book", anchor: ANCHOR });
    expect(await owner.policy.count({ where: { orgId } })).toBe(demo.book.policies.length);
    expect(await owner.jobRun.findFirst({ where: { orgId, idempotencyKey: `seed:${orgId}:${ANCHOR}:${demo.book.history[0] ?? ""}` } })).toMatchObject({ type: "seed_sandbox", status: "queued" });
    expect(queue.sent).toHaveLength(2);
  }, 300_000);

  it("closes the imported history months into snapshots that recompute from their lines, once", async () => {
    const queue = new FakeQueue();
    const env = { JOBS: queue.asBinding(), STATEMENTS: bucket.asBinding() } as unknown as JobEnv;
    const run = () =>
      runSeedSandboxJob({ jobId: randomUUID(), type: "seed_sandbox", payload: { stage: "close", anchor: ANCHOR }, ctx: { userId, orgId, requestId: "test" }, db: app, env, progress: () => Promise.resolve() });

    await run();
    const closed = await owner.period.findMany({ where: { orgId, status: "closed" }, orderBy: { month: "asc" }, select: { id: true, month: true } });
    expect(closed.map((period) => period.month.toISOString().slice(0, 7))).toEqual([demo.book.history[0], demo.book.history.at(-1)]);
    expect(await owner.period.findFirst({ where: { orgId, month: new Date(`${ANCHOR}-01T00:00:00Z`) }, select: { status: true } })).toEqual({ status: "open" });

    for (const period of closed) {
      const snapshots = await owner.payoutSnapshot.findMany({ where: { periodId: period.id }, select: { advisorId: true, grossCommissionMinor: true, clawbacksMinor: true, lineCount: true } });
      expect(snapshots.length).toBeGreaterThan(0);
      for (const snapshot of snapshots) {
        const lines = await owner.statementLine.findMany({ where: { orgId, period: period.month, advisorId: snapshot.advisorId, matchStatus: "matched" }, select: { kind: true, amountMinor: true } });
        expect(snapshot.lineCount).toBe(lines.length);
        expect(snapshot.grossCommissionMinor).toBe(lines.filter((line) => line.kind !== "clawback").reduce((sum, line) => sum + line.amountMinor, 0n));
        expect(snapshot.clawbacksMinor).toBe(lines.filter((line) => line.kind === "clawback").reduce((sum, line) => sum + line.amountMinor, 0n));
      }
    }

    // A redelivered close stage changes nothing and is the last stage.
    const before = await owner.payoutSnapshot.count({ where: { orgId } });
    await run();
    expect(await owner.payoutSnapshot.count({ where: { orgId } })).toBe(before);
    expect(queue.sent).toEqual([]);
  }, 300_000);
});
