import { randomUUID } from "node:crypto";

import { describeTableIsolation } from "../support/isolation";

describeTableIsolation("password_reset_links", {
  rows: (seed) => seed.passwordResetLinks,
  list: async (tx) => (await tx.passwordResetLink.findMany({ select: { id: true } })).map((row) => row.id),
  // Owners see their organisation's links; nobody else sees any.
  read: { owner: ["x"], manager: [], advisorA: [], advisorB: [] },
  // Written only by app.issue_password_reset() and app.consume_password_reset() (ADR 0017): no grants.
  update: {
    run: async (tx, id) => (await tx.passwordResetLink.updateMany({ where: { id }, data: { usedAt: new Date() } })).count,
    allowed: {},
  },
  remove: { run: async (tx, id) => (await tx.passwordResetLink.deleteMany({ where: { id } })).count, allowed: {} },
  insert: {
    run: (tx, s) =>
      tx.passwordResetLink.create({
        data: {
          orgId: s.orgId,
          userId: s.userId,
          // Anyone but the target, so only the missing INSERT grant can stop it.
          issuedById: randomUUID(),
          tokenHash: "e".repeat(64),
          expiresAt: new Date(Date.now() + 3_600_000),
        },
      }),
    allowed: [],
  },
});
