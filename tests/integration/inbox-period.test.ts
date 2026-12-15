import { randomUUID } from "node:crypto";

import { describe, expect, it } from "vitest";

import { getInbox } from "@/features/matching/server/inbox";

import { memberCtx } from "../support/contexts";
import { sha256Hex } from "../support/fixtures";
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

  it("opens on an older open period whose uploaded statements wait for their import (M9 re-check R7)", async () => {
    const { orgX } = h.world();
    const sha = sha256Hex(randomUUID());
    const file = await h.owner().statementFile.create({
      data: {
        orgId: orgX,
        insurerId: h.seed().insurers.x,
        period: new Date("2026-10-01T00:00:00Z"),
        status: "stored",
        originalName: "rijen.csv",
        fileKind: "csv",
        contentType: "text/csv",
        sizeBytes: 10,
        sha256: sha,
        r2Key: `org/${orgX}/statements/${randomUUID()}/${sha}.csv`,
      },
    });
    try {
      expect(await opened()).toMatchObject({ period: "2026-10", waitingFiles: 1, totalLines: 0 });
      // An advisor never sees statements: no waiting count.
      const advisor = await getInbox(h.db(), memberCtx(h.world().advisorX, orgX, "advisor", { advisorId: h.world().advisorIdA }), { period: "2026-10" });
      expect(advisor).toMatchObject({ ok: true, value: { waitingFiles: 0 } });
    } finally {
      await h.owner().statementFile.update({ where: { id: file.id }, data: { status: "discarded" } });
    }
    expect(await opened()).toMatchObject({ period: "2026-11", waitingFiles: 0 });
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
