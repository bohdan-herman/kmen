import { describe, expect, it } from "vitest";

import { type Tx } from "@/server/db/tx";

import { setupIsolationWorld } from "../support/isolation";

/**
 * SEC-22 (security re-check 2026-12-15, docs/security/reviews/M9.md): ADR 0021
 * derives read access from rows an advisor may write. The write policies do not
 * pin the reference that grants the read, so in SQL — without the data layer's
 * checks — an advisor can widen their own read view to a colleague's book.
 * Both cases FAIL on c0e0d0d; they pass once the INSERT/UPDATE checks (or a
 * trigger) require the referenced client/policy to be readable by the writer.
 */
const h = setupIsolationWorld();

async function readColleagueRows(tx: Tx, clientId: string, policyId: string | null) {
  const client = await tx.client.findUnique({ where: { id: clientId }, select: { id: true } });
  const policy = policyId === null ? null : await tx.policy.findUnique({ where: { id: policyId }, select: { id: true } });
  return { client, policy };
}

describe("SEC-22 — an advisor's own writes must not grant reads of a colleague's book", () => {
  it("a policy filed in the advisor's own book for a colleague's client does not reveal that client", async () => {
    const { advisorX, orgX, advisorIdA } = h.world();
    const { clients, insurers } = h.seed();
    const outcome = await h.attempt(advisorX, orgX, async (tx) => {
      const before = await readColleagueRows(tx, clients.xB, null);
      await tx.policy.create({
        data: {
          orgId: orgX,
          clientId: clients.xB,
          insurerId: insurers.x,
          advisorId: advisorIdA,
          productLine: "household",
          policyNumber: "SEC22-1",
          policyKey: "SEC221",
          termKind: "indefinite",
          startDate: new Date("2026-01-01"),
          currentPeriodStart: new Date("2026-01-01"),
          currentPeriodEnd: new Date("2027-01-01"),
          paymentFrequency: "annual",
          premiumAnnualMinor: 500_00n,
        },
        select: { id: true },
      });
      return { before, after: await readColleagueRows(tx, clients.xB, null) };
    });
    // Secure outcomes: the insert is refused, or it is accepted but the client stays invisible.
    if (outcome.ok) {
      expect(outcome.value.before.client).toBeNull();
      expect(outcome.value.after.client).toBeNull();
    }
  });

  it("a deadline action the advisor inserts for a colleague's policy, assigned to themselves, does not reveal it", async () => {
    const { advisorX, orgX, advisorIdA } = h.world();
    const { clients, policies } = h.seed();
    const outcome = await h.attempt(advisorX, orgX, async (tx) => {
      const before = await readColleagueRows(tx, clients.xB, policies.xB);
      await tx.deadlineAction.createMany({
        data: [
          {
            orgId: orgX,
            kind: "renewal_notice",
            subjectKey: `policy:${policies.xB}:2031-01-01`,
            dueOn: new Date("2026-11-20"),
            policyId: policies.xB,
            advisorId: advisorIdA,
            assigneeId: advisorX,
          },
        ],
      });
      return { before, after: await readColleagueRows(tx, clients.xB, policies.xB) };
    });
    if (outcome.ok) {
      expect(outcome.value.before).toEqual({ client: null, policy: null });
      expect(outcome.value.after).toEqual({ client: null, policy: null });
    }
  });
});
