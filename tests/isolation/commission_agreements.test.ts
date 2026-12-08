import { describeTableIsolation } from "../support/isolation";

describeTableIsolation("commission_agreements", {
  rows: (seed) => seed.agreements,
  list: async (tx) => (await tx.commissionAgreement.findMany({ select: { id: true } })).map((row) => row.id),
  // Commission rates are the office's business secret: advisors never see them.
  read: { owner: ["x"], manager: ["x"], advisorA: [], advisorB: [] },
  update: {
    run: async (tx, id) => (await tx.commissionAgreement.updateMany({ where: { id }, data: { renewalRateBp: 600 } })).count,
    allowed: { owner: ["x"], manager: ["x"] },
  },
  remove: { run: async (tx, id) => (await tx.commissionAgreement.deleteMany({ where: { id } })).count, allowed: {} },
  insert: {
    run: (tx, s) =>
      tx.commissionAgreement.create({
        data: {
          orgId: s.orgId,
          insurerId: s.insurerId,
          productLine: "travel",
          effectiveFrom: new Date("2026-01-01"),
          firstYearRateBp: 1500,
          renewalRateBp: 1000,
          clawbackMethod: "none",
        },
      }),
    allowed: ["owner", "manager"],
  },
});
