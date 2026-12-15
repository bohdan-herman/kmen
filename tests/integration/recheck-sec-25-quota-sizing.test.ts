import { afterAll, describe, expect, it } from "vitest";

import { createOwnerDb } from "../support/db";

/**
 * SEC-25 (security re-check 2026-12-15, docs/security/reviews/M9.md): the
 * tenant quotas (SEC-01) bound the shared demo and sandboxes, but a standard
 * organisation may hold 500,000 lines and a user may create five of them. One
 * statement line costs ≈ 1,165 bytes with its indexes for a typical row and
 * ≈ 4,400 bytes with the largest raw snapshot the schema accepts (measured on
 * Postgres 18 with the table's own indexes). The whole service shares one
 * 1 GB Neon project, so one signed-up account — a single Turnstile solve — can
 * fill it and stop writes for every tenant. The pin: what one user may store
 * on their own, at the typical size, stays below the 70 % storage alarm.
 * FAILS on c0e0d0d (5 × 500,000 × 1,165 B ≈ 2.9 GB).
 */
const PLAN_BYTES = 1_000_000_000;
const ALARM_SHARE = 0.7;
const TYPICAL_LINE_BYTES = 1_165;
const STANDARD_ORGS_PER_USER = 5;

const owner = createOwnerDb();

afterAll(async () => {
  await owner.$disconnect();
});

describe("SEC-25 — one user's line quota fits inside the database plan", () => {
  it("keeps five standard organisations' lines below the storage alarm", async () => {
    const [quota] = await owner.$queryRaw<{ max_lines: bigint }[]>`SELECT max_lines FROM app.org_quota('standard')`;
    const perUserBytes = Number(quota?.max_lines ?? 0n) * STANDARD_ORGS_PER_USER * TYPICAL_LINE_BYTES;
    expect(perUserBytes).toBeLessThan(PLAN_BYTES * ALARM_SHARE);
  });
});
