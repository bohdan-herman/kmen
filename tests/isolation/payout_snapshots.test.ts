import { describeTableIsolation } from "../support/isolation";

const BOTH = ["xA", "xB"] as const;

describeTableIsolation("payout_snapshots", {
  rows: (seed) => seed.payoutSnapshots,
  list: async (tx) => (await tx.payoutSnapshot.findMany({ select: { id: true } })).map((row) => row.id),
  read: { owner: BOTH, manager: BOTH, advisorA: ["xA"], advisorB: ["xB"] },
  // Append-only: no UPDATE or DELETE grant (and a trigger behind it).
  update: {
    run: async (tx, id) => (await tx.payoutSnapshot.updateMany({ where: { id }, data: { lineCount: 2 } })).count,
    allowed: {},
  },
  remove: { run: async (tx, id) => (await tx.payoutSnapshot.deleteMany({ where: { id } })).count, allowed: {} },
  // Snapshots are written only while their period is closing (inside the
  // close transaction); the attempt puts the period there first, which RLS
  // allows managers only.
  insert: {
    run: async (tx, s) => {
      await tx.period.updateMany({ where: { id: s.periodId }, data: { status: "closing" } });
      return tx.payoutSnapshot.create({
        data: {
          orgId: s.orgId,
          periodId: s.periodId,
          advisorId: s.houseAdvisorId,
          grossCommissionMinor: 0n,
          clawbacksMinor: 0n,
          adjustmentsMinor: 0n,
          splitBp: 10000,
          advisorShareMinor: 0n,
          lineCount: 0,
        },
      });
    },
    allowed: ["owner", "manager"],
  },
});
