import { describe, expect, it } from "vitest";

import { isPermissionDenied } from "../support/errors";
import { setupIsolationWorld } from "../support/isolation";

const h = setupIsolationWorld();

const CODES = ["CZ-OZ-2803-2", "CZ-OZ-2805-A", "CZ-OZ-2805-B", "CZ-OZ-2807", "CZ-ZDPZ-50", "CZ-ZPOV-24"];

describe("legal_rules — global reference data", () => {
  it("is readable by every signed-in user, with or without an organisation", async () => {
    const { ownerX, advisorX, outsider, orgX } = h.world();
    for (const [userId, orgId] of [
      [ownerX, orgX],
      [advisorX, orgX],
      [outsider, null],
    ] as const) {
      const codes = await h.as(userId, orgId, async (tx) =>
        [...new Set((await tx.legalRule.findMany({ select: { code: true } })).map((rule) => rule.code))].toSorted(),
      );
      expect(codes).toEqual(CODES);
    }
  });

  it("cannot be inserted, edited or deleted by anyone at runtime", async () => {
    const { ownerX, orgX } = h.world();
    const attempts = [
      h.attempt(ownerX, orgX, (tx) =>
        tx.legalRule.create({
          data: {
            code: "CZ-FAKE",
            titleCs: "x",
            titleEn: "x",
            summaryEn: "x",
            params: {},
            effectiveFrom: new Date("2026-01-01"),
            sourceUrl: "https://example.com",
            verifiedOn: new Date("2026-01-01"),
          },
        }),
      ),
      h.attempt(ownerX, orgX, (tx) => tx.legalRule.updateMany({ data: { titleEn: "Changed" } })),
      h.attempt(ownerX, orgX, (tx) => tx.legalRule.deleteMany({})),
    ];
    for (const outcome of await Promise.all(attempts)) {
      expect(!outcome.ok && isPermissionDenied(outcome.error)).toBe(true);
    }
  });

  it("refuses edits even from the owner role (append-only trigger)", async () => {
    await expect(h.owner().legalRule.updateMany({ data: { titleEn: "Changed" } })).rejects.toThrow(/append-only/);
  });
});
