import { describeTableIsolation } from "../support/isolation";

const OWNERS_VIEWS = ["xOwnerPrivate", "xOwnerShared"] as const;

describeTableIsolation("saved_views", {
  rows: (seed) => seed.savedViews,
  list: async (tx) => (await tx.savedView.findMany({ select: { id: true } })).map((row) => row.id),
  // Own views plus the ones shared in the organisation; only the author edits.
  read: {
    owner: OWNERS_VIEWS,
    manager: ["xOwnerShared"],
    advisorA: ["xOwnerShared", "xA"],
    advisorB: ["xOwnerShared"],
  },
  update: {
    run: async (tx, id) => (await tx.savedView.updateMany({ where: { id }, data: { state: { sort: "updated" } } })).count,
    allowed: { owner: OWNERS_VIEWS, advisorA: ["xA"] },
  },
  remove: {
    run: async (tx, id) => (await tx.savedView.deleteMany({ where: { id } })).count,
    allowed: { owner: OWNERS_VIEWS, advisorA: ["xA"] },
  },
  insert: {
    run: (tx, s) => tx.savedView.create({ data: { orgId: s.orgId, userId: s.userId, screen: "inbox", name: "Nový", state: {} } }),
    allowed: ["owner", "manager", "advisorA", "advisorB"],
  },
});
