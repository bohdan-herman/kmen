import { randomUUID } from "node:crypto";

import { sha256Hex } from "../support/fixtures";
import { describeTableIsolation } from "../support/isolation";

describeTableIsolation("invitations", {
  rows: (seed) => seed.invitations,
  list: async (tx) => (await tx.invitation.findMany({ select: { id: true } })).map((row) => row.id),
  read: { owner: ["x"], manager: [], advisorA: [], advisorB: [] },
  // No UPDATE grant: an invitation is created, revoked (deleted) or accepted through app.accept_invitation().
  update: {
    run: async (tx, id) => (await tx.invitation.updateMany({ where: { id }, data: { role: "advisor" } })).count,
    allowed: {},
  },
  remove: { run: async (tx, id) => (await tx.invitation.deleteMany({ where: { id } })).count, allowed: { owner: ["x"] } },
  insert: {
    run: (tx, s) =>
      tx.invitation.create({
        data: {
          orgId: s.orgId,
          tokenHash: sha256Hex(randomUUID()),
          role: "manager",
          createdById: s.userId,
          expiresAt: new Date(Date.now() + 86_400_000),
        },
      }),
    allowed: ["owner"],
  },
});
