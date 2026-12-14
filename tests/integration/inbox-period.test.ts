import { describe, expect, it } from "vitest";

import { getInbox } from "@/features/matching/server/inbox";

import { memberCtx } from "../support/contexts";
import { setupIsolationWorld } from "../support/isolation";

/**
 * The month the inbox opens on (M9 review M16): the oldest open period with
 * statements or exceptions, not the running month, and whether that month
 * is over (only then is closing it offered). Its own world: it adds periods.
 */
const h = setupIsolationWorld();

const manager = () => memberCtx(h.world().managerX, h.world().orgX, "manager");

async function opened() {
  const result = await getInbox(h.db(), manager(), {});
  if (!result.ok) {
    throw new Error(result.code);
  }
  return result.value;
}

describe("inbox default period", () => {
  it("opens on the oldest open period that has work, never an empty one before or after it", async () => {
    const { orgX } = h.world();
    // The seed's November has an import; an empty October and December are open too.
    await h.owner().period.createMany({
      data: [
        { orgId: orgX, month: new Date("2026-10-01T00:00:00Z") },
        { orgId: orgX, month: new Date("2099-12-01T00:00:00Z") },
      ],
    });
    expect(await opened()).toMatchObject({ period: "2026-11", periodEnded: true });
  });

  it("says a running month has not ended", async () => {
    const result = await getInbox(h.db(), manager(), { period: "2099-12" });
    expect(result).toMatchObject({ ok: true, value: { period: "2099-12", periodEnded: false, totalLines: 0 } });
  });

  it("falls back to the newest open period when no open period has work", async () => {
    const { orgX, periodMonth } = h.world();
    await h.owner().period.updateMany({ where: { orgId: orgX, month: periodMonth }, data: { status: "closed", closedAt: new Date() } });
    expect((await opened()).period).toBe("2099-12");
  });
});
