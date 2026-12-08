import { describeTableIsolation } from "../support/isolation";

describeTableIsolation("mapping_templates", {
  rows: (seed) => seed.mappingTemplates,
  list: async (tx) => (await tx.mappingTemplate.findMany({ select: { id: true } })).map((row) => row.id),
  read: { owner: ["x"], manager: ["x"], advisorA: [], advisorB: [] },
  update: {
    run: async (tx, id) => (await tx.mappingTemplate.updateMany({ where: { id }, data: { isDefault: true } })).count,
    allowed: { owner: ["x"], manager: ["x"] },
  },
  // Templates are versioned, never deleted while imports refer to them.
  remove: { run: async (tx, id) => (await tx.mappingTemplate.deleteMany({ where: { id } })).count, allowed: {} },
  insert: {
    run: (tx, s) =>
      tx.mappingTemplate.create({
        data: { orgId: s.orgId, insurerId: s.insurerId, name: "Nová šablona", spec: {}, createdById: s.userId },
      }),
    allowed: ["owner", "manager"],
  },
});
