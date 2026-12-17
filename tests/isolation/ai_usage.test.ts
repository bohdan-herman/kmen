import { describeTableIsolation } from "../support/isolation";

describeTableIsolation("ai_usage", {
  rows: (seed) => seed.aiUsage,
  list: async (tx) => (await tx.aiUsage.findMany({ select: { id: true } })).map((row) => row.id),
  read: { owner: ["x"], manager: ["x"], advisorA: [], advisorB: [] },
  update: {
    run: async (tx, id) => (await tx.aiUsage.updateMany({ where: { id }, data: { costMicroUsd: 0n } })).count,
    allowed: {},
  },
  remove: { run: async (tx, id) => (await tx.aiUsage.deleteMany({ where: { id } })).count, allowed: {} },
  // The mapping suggestion is a manager feature (ADR 0012).
  insert: {
    run: (tx, s) =>
      tx.aiUsage.create({
        data: {
          orgId: s.orgId,
          userId: s.userId,
          feature: "mapping_suggestion",
          model: "test-model",
          inputTokens: 10,
          outputTokens: 10,
          costMicroUsd: 5n,
          stopReason: "end_turn",
          latencyMs: 100,
        },
      }),
    allowed: ["owner", "manager"],
  },
});
