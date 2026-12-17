import { afterEach, describe, expect, it, vi } from "vitest";

import type { Db } from "@/server/db/create";
import type { JobEnv } from "@/server/jobs/env";
import { DAILY_MAINTENANCE_CRON, forEachOrg, NIGHTLY_DEMO_CRON, runScheduledTasks, type ScheduledTask } from "@/server/jobs/scheduled";
import { createScheduledHandler } from "@/server/jobs/worker-handlers";

afterEach(() => {
  vi.restoreAllMocks();
});

function logged(spy: { mock: { calls: unknown[][] } }): Record<string, unknown>[] {
  return spy.mock.calls.map((call) => JSON.parse(String(call[0])) as Record<string, unknown>);
}

const RUN = { cron: DAILY_MAINTENANCE_CRON, db: {} as Db, env: {} as JobEnv, now: new Date("2026-12-10T01:15:00Z") };

describe("createScheduledHandler", () => {
  it("logs the cron expression that fired and ignores schedules without tasks", async () => {
    const info = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const task = { name: "never", run: vi.fn(() => Promise.resolve(0)) };
    await createScheduledHandler({ [DAILY_MAINTENANCE_CRON]: [task] })({ cron: "0 2 1 * *", scheduledTime: 0 }, {});
    expect(logged(info)).toEqual([expect.objectContaining({ event: "cron.tick", cron: "0 2 1 * *" })]);
    expect(task.run).not.toHaveBeenCalled();
  });

  it("refuses to run tasks without valid bindings, naming only the bindings", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const handler = createScheduledHandler({ [NIGHTLY_DEMO_CRON]: [{ name: "x", run: () => Promise.resolve(0) }] });
    await expect(handler({ cron: NIGHTLY_DEMO_CRON, scheduledTime: 0 }, { APP_ENV: "local", DEMO_ACCOUNT_PASSWORD: "secret-value-123" })).rejects.toThrow(
      /^Invalid job configuration: HYPERDRIVE, JOBS, STATEMENTS$/,
    );
  });
});

describe("runScheduledTasks", () => {
  it("runs every task in order, keeps going after a failure and returns the failed names", async () => {
    const info = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const order: string[] = [];
    const task = (name: string, outcome: () => Promise<number>): ScheduledTask => ({
      name,
      run: () => {
        order.push(name);
        return outcome();
      },
    });
    const failed = await runScheduledTasks(
      [task("first", () => Promise.resolve(3)), task("broken", () => Promise.reject(new Error("db down: secret detail"))), task("last", () => Promise.resolve(0))],
      RUN,
    );
    expect(order).toEqual(["first", "broken", "last"]);
    expect(failed).toEqual(["broken"]);
    expect(logged(info)).toEqual([
      expect.objectContaining({ event: "cron.first", count: 3, cron: DAILY_MAINTENANCE_CRON }),
      expect.objectContaining({ event: "cron.last", count: 0 }),
    ]);
    const [failure] = logged(error);
    expect(failure).toMatchObject({ event: "cron.broken.failed", level: "error" });
    expect(JSON.stringify(failure)).not.toContain("secret detail");
  });

  it("passes the trigger's time to the tasks", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    let seen: Date | undefined;
    const clock: ScheduledTask = {
      name: "clock",
      run: ({ now }) => {
        seen = now;
        return Promise.resolve(0);
      },
    };
    await runScheduledTasks([clock], RUN);
    expect(seen?.toISOString()).toBe("2026-12-10T01:15:00.000Z");
  });
});

describe("forEachOrg", () => {
  it("handles every organisation, logs the failing ones by id and fails afterwards", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const seen: string[] = [];
    const orgs = [{ org_id: "a" }, { org_id: "b" }, { org_id: "c" }];
    await expect(
      forEachOrg("rollover", orgs, (org) => {
        seen.push(org.org_id);
        return org.org_id === "b" ? Promise.reject(new Error("boom")) : Promise.resolve(2);
      }),
    ).rejects.toThrow("rollover: 1 of 3 organisations failed");
    expect(seen).toEqual(["a", "b", "c"]);
    expect(logged(error)).toEqual([expect.objectContaining({ event: "cron.rollover.org_failed", orgId: "b" })]);
  });

  it("sums what the organisations handled", async () => {
    await expect(forEachOrg("x", [{ org_id: "a" }, { org_id: "b" }], () => Promise.resolve(4))).resolves.toBe(8);
  });
});
