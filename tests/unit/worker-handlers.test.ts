import { afterEach, describe, expect, it, vi } from "vitest";

import { DAILY_MAINTENANCE_CRON, handleScheduled } from "@/server/jobs/worker-handlers";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("handleScheduled", () => {
  it("logs the cron expression that fired and does nothing else for schedules that arrive later (M7)", async () => {
    const info = vi.spyOn(console, "log").mockImplementation(() => undefined);
    await handleScheduled({ cron: "0 2 1 * *" }, {});
    expect(JSON.parse(String(info.mock.calls[0]?.[0]))).toMatchObject({ event: "cron.tick", cron: "0 2 1 * *" });
    expect(info).toHaveBeenCalledOnce();
  });

  it("refuses to run the daily sweep without valid bindings, naming only the bindings", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    await expect(handleScheduled({ cron: DAILY_MAINTENANCE_CRON }, { APP_ENV: "local" })).rejects.toThrow(/HYPERDRIVE/);
  });
});
