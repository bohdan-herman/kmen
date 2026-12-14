import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Db } from "@/server/db/create";
import type { JobEnv } from "@/server/jobs/env";
import type { JobMessage } from "@/server/jobs/messages";
import type { StaleJob } from "@/server/jobs/runs";

/*
 * The daily server tasks (ADR 0011) around their database calls: what the
 * stale-job sweep counts and sends, that one job failing does not stop the
 * others but fails the task, and what the self-check reports. The SQL of
 * the calls themselves is covered against Postgres in maintenance.test.ts.
 */

const runs = vi.hoisted(() => ({ listStaleJobs: vi.fn(), requeueStaleJob: vi.fn() }));
const maintenance = vi.hoisted(() => ({ jobHealth: vi.fn(), databaseBytes: vi.fn() }));
const log = vi.hoisted(() => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }));

vi.mock("@/server/jobs/runs", () => runs);
vi.mock("@/server/jobs/maintenance", () => maintenance);
vi.mock("@/server/log", async (importOriginal) => ({ ...(await importOriginal<object>()), log }));

const { selfCheckTask, staleJobsTask, sweepStaleJobs } = await import("@/server/jobs/cron");

const db = {} as Db;
const NOW = new Date("2026-12-10T01:15:00Z");

function stale(index: number): StaleJob {
  return { job_id: `00000000-0000-7000-8000-00000000000${index}`, org_id: "00000000-0000-7000-8000-0000000000aa", actor_user_id: "00000000-0000-7000-8000-0000000000bb", job_type: "match_import" };
}

function messageOf(job: StaleJob): JobMessage {
  return { jobId: job.job_id, type: job.job_type, orgId: job.org_id, actorUserId: job.actor_user_id };
}

function queue(failFor: ReadonlySet<string> = new Set()) {
  const sent: unknown[] = [];
  return {
    sent,
    binding: {
      send: vi.fn((body: JobMessage) => {
        if (failFor.has(body.jobId)) {
          return Promise.reject(new Error("queue unavailable"));
        }
        sent.push(body);
        return Promise.resolve();
      }),
      sendBatch: vi.fn(),
    } as unknown as Queue,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  maintenance.databaseBytes.mockResolvedValue(150 * 1024 ** 2);
});

describe("sweepStaleJobs", () => {
  it("sends each requeued job and counts it; a buried job (null message) is neither sent nor counted", async () => {
    const jobs = [stale(1), stale(2), stale(3)];
    runs.listStaleJobs.mockResolvedValue(jobs);
    runs.requeueStaleJob.mockImplementation((_db: Db, job: StaleJob) => Promise.resolve(job.job_id === jobs[1]?.job_id ? null : messageOf(job)));
    const { binding, sent } = queue();
    expect(await sweepStaleJobs(db, binding)).toEqual({ requeued: 2, failed: 0 });
    expect(sent).toEqual([messageOf(stale(1)), messageOf(stale(3))]);
    expect(runs.requeueStaleJob).toHaveBeenCalledTimes(3);
  });

  it("keeps going after a job fails and logs only ids", async () => {
    const jobs = [stale(1), stale(2), stale(3)];
    runs.listStaleJobs.mockResolvedValue(jobs);
    runs.requeueStaleJob.mockImplementation((_db: Db, job: StaleJob) => (job.job_id === jobs[0]?.job_id ? Promise.reject(new Error("deadlock")) : Promise.resolve(messageOf(job))));
    const { binding, sent } = queue(new Set([stale(3).job_id]));
    expect(await sweepStaleJobs(db, binding)).toEqual({ requeued: 1, failed: 2 });
    expect(sent).toEqual([messageOf(stale(2))]);
    expect(log.error).toHaveBeenCalledTimes(2);
    expect(log.error).toHaveBeenCalledWith("cron.requeue_failed", expect.objectContaining({ jobId: stale(1).job_id, orgId: stale(1).org_id }));
  });
});

describe("staleJobsTask", () => {
  it("returns how many jobs went back to the queue", async () => {
    runs.listStaleJobs.mockResolvedValue([stale(1)]);
    runs.requeueStaleJob.mockResolvedValue(messageOf(stale(1)));
    const { binding } = queue();
    expect(staleJobsTask.name).toBe("stale_jobs");
    expect(await staleJobsTask.run({ cron: "15 1 * * *", db, env: { JOBS: binding } as JobEnv, now: NOW })).toBe(1);
  });

  it("fails the task when a job could not be re-sent, so the invocation shows as failed", async () => {
    runs.listStaleJobs.mockResolvedValue([stale(1)]);
    runs.requeueStaleJob.mockResolvedValue(messageOf(stale(1)));
    const { binding } = queue(new Set([stale(1).job_id]));
    await expect(staleJobsTask.run({ cron: "15 1 * * *", db, env: { JOBS: binding } as JobEnv, now: NOW })).rejects.toThrow("stale jobs: 1 could not be re-sent");
  });
});

describe("selfCheckTask", () => {
  it("looks back one day and logs dead and stuck jobs as errors, by count only", async () => {
    maintenance.jobHealth.mockResolvedValue({ deadJobs: 2, stuckJobs: 1 });
    expect(await selfCheckTask.run({ cron: "15 1 * * *", db, env: {} as JobEnv, now: NOW })).toBe(3);
    expect(maintenance.jobHealth).toHaveBeenCalledWith(db, new Date("2026-12-09T01:15:00Z"));
    expect(log.error).toHaveBeenCalledWith("cron.self_check.dead_jobs", { cron: "15 1 * * *", count: 2 });
    expect(log.error).toHaveBeenCalledWith("cron.self_check.stuck_jobs", { cron: "15 1 * * *", count: 1 });
  });

  it("stays quiet when every job is healthy and the database is well inside the plan", async () => {
    maintenance.jobHealth.mockResolvedValue({ deadJobs: 0, stuckJobs: 0 });
    maintenance.databaseBytes.mockResolvedValue(Math.floor(0.7 * 1024 ** 3));
    expect(await selfCheckTask.run({ cron: "15 1 * * *", db, env: {} as JobEnv, now: NOW })).toBe(0);
    expect(log.error).not.toHaveBeenCalled();
  });

  it("raises the storage alarm above 70 % of the plan's 1 GB, in MiB (SEC-01)", async () => {
    maintenance.jobHealth.mockResolvedValue({ deadJobs: 0, stuckJobs: 0 });
    maintenance.databaseBytes.mockResolvedValue(800 * 1024 ** 2);
    expect(await selfCheckTask.run({ cron: "15 1 * * *", db, env: {} as JobEnv, now: NOW })).toBe(1);
    expect(log.error).toHaveBeenCalledWith("cron.self_check.storage", { cron: "15 1 * * *", count: 800 });
  });
});
