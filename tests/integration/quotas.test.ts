import { randomBytes, randomUUID } from "node:crypto";

import { describe, expect, it } from "vitest";

import { createImport } from "@/features/imports/server/ingest";
import { createOrganization } from "@/features/orgs/server/organizations";
import { registerStatement } from "@/features/statements/server/files";
import { databaseBytes } from "@/server/jobs/maintenance";

import { memberCtx, userCtx } from "../support/contexts";
import { sqlStateOf } from "../support/errors";
import { setupIsolationWorld } from "../support/isolation";

/**
 * Tenant quotas (security review M9, SEC-01; T-DOS-02, T-IN-02): limits on
 * live statement files, their bytes and the lines of live imports per
 * organisation, and on organisations per user, all enforced in the database
 * (migration tenant_quotas), so no code path can skip them. The standard tier
 * is tested: 5,000 files, 2 GiB, 500,000 lines, 5 organisations per user.
 */

const h = setupIsolationWorld();
const MIB = 1024 * 1024;

function sha(): string {
  return randomBytes(32).toString("hex");
}

/** Statement files written as the owner, as a long-lived organisation would have them. */
async function storedFiles(orgId: string, sizes: number[]): Promise<string[]> {
  const { ownerX } = h.world();
  const insurerId = orgId === h.world().orgX ? h.seed().insurers.x : h.seed().insurers.y;
  const rows = sizes.map((sizeBytes) => {
    const id = randomUUID();
    return {
      id,
      orgId,
      insurerId,
      period: new Date("2026-10-01T00:00:00Z"),
      status: "stored" as const,
      originalName: "stary.csv",
      fileKind: "csv" as const,
      contentType: "text/csv",
      sizeBytes,
      sha256: sha(),
      r2Key: `org/${orgId}/statements/${id}/x.csv`,
      uploadedById: orgId === h.world().orgX ? ownerX : h.world().ownerY,
    };
  });
  await h.owner().statementFile.createMany({ data: rows });
  return rows.map((row) => row.id);
}

describe("per-organisation quotas", () => {
  it("refuses an import beyond the organisation's line quota, through the data layer and in SQL", async () => {
    const { managerX, orgX, ownerX } = h.world();
    const manager = memberCtx(managerX, orgX, "manager");
    const fileIds = await storedFiles(orgX, [1_000, 1_000, 1_000, 1_000]);
    const [a = "", b = "", c = "", last = ""] = fileIds;
    // 499,990 lines already live in three imports.
    await h.owner().statementImport.createMany({
      data: [
        [a, 200_000],
        [b, 200_000],
        [c, 99_990],
      ].map(([fileId, rows]) => ({
        orgId: orgX,
        insurerId: h.seed().insurers.x,
        fileId: String(fileId),
        period: new Date("2026-10-01T00:00:00Z"),
        status: "ready" as const,
        rulesVersion: 1,
        declaredRowCount: Number(rows),
        declaredChunkCount: Math.ceil(Number(rows) / 2_000),
        declaredAmountMinor: 0n,
        idempotencyKey: randomUUID(),
        createdById: ownerX,
      })),
    });
    const input = (rows: number) => ({
      orgId: orgX,
      fileId: last,
      mappingTemplateId: null,
      encoding: null,
      declaredRowCount: rows,
      declaredChunkCount: Math.ceil(rows / 2_000),
      declaredAmountMinor: 0,
      skippedRowCount: 0,
      idempotencyKey: randomUUID(),
    });
    try {
      expect(await createImport(h.db(), manager, input(11))).toEqual({ ok: false, code: "QUOTA_EXCEEDED" });
      // A discarded import gives its lines back.
      await h.owner().statementImport.updateMany({ where: { fileId: c }, data: { status: "discarded" } });
      expect(await createImport(h.db(), manager, input(11))).toMatchObject({ ok: true });
      await h.owner().statementImport.updateMany({ where: { fileId: c }, data: { status: "ready" } });
      const direct = await h.attempt(managerX, orgX, (tx) =>
        tx.statementImport.create({
          data: { orgId: orgX, insurerId: h.seed().insurers.x, fileId: last, period: new Date("2026-10-01T00:00:00Z"), rulesVersion: 1, declaredRowCount: 1, declaredChunkCount: 1, declaredAmountMinor: 0n, idempotencyKey: randomUUID(), createdById: managerX },
        }),
      );
      expect(!direct.ok && sqlStateOf(direct.error)).toBe("54000");
    } finally {
      await h.owner().statementImport.deleteMany({ where: { fileId: { in: fileIds } } });
      await h.owner().statementFile.deleteMany({ where: { id: { in: fileIds } } });
    }
  });

  it("refuses a statement file beyond the organisation's byte quota, and a revived one too", async () => {
    const { ownerY, orgY } = h.world();
    const owner = memberCtx(ownerY, orgY, "owner");
    // Fill the organisation to 8 MiB below 2 GiB with files of at most 15 MiB: 8 MiB more fits, 9 MiB does not.
    const live = await h.owner().statementFile.aggregate({ where: { orgId: orgY, status: { not: "discarded" } }, _sum: { sizeBytes: true } });
    const remaining = 2048 * MIB - (live._sum.sizeBytes ?? 0) - 8 * MIB;
    const sizes = Array.from({ length: Math.floor(remaining / (15 * MIB)) }, () => 15 * MIB);
    if (remaining % (15 * MIB) > 0) {
      sizes.push(remaining % (15 * MIB));
    }
    const fileIds = await storedFiles(orgY, sizes);
    const register = (sizeBytes: number) =>
      registerStatement(h.db(), owner, { orgId: orgY, insurerId: h.seed().insurers.y, period: "2026-11", originalName: "novy.csv", fileKind: "csv", sizeBytes, sha256: sha() });
    try {
      expect(await register(9 * MIB)).toEqual({ ok: false, code: "QUOTA_EXCEEDED" });
      const fits = await register(8 * MIB);
      expect(fits).toMatchObject({ ok: true });
      // Discarding frees the space; reviving the discarded file is checked again.
      const [first = ""] = fileIds;
      await h.owner().statementFile.update({ where: { id: first }, data: { status: "discarded" } });
      const room = await register(8 * MIB);
      expect(room).toMatchObject({ ok: true });
      const revive = await h.attempt(ownerY, orgY, (tx) => tx.statementFile.update({ where: { id: first }, data: { status: "uploading" } }));
      expect(!revive.ok && sqlStateOf(revive.error)).toBe("54000");
    } finally {
      await h.owner().statementFile.deleteMany({ where: { orgId: orgY, originalName: { in: ["stary.csv", "novy.csv"] } } });
    }
  });
});

describe("per-user quotas", () => {
  it("lets a user create at most five standard organisations", async () => {
    const { outsider } = h.world();
    const created: string[] = [];
    try {
      for (let index = 0; index < 5; index += 1) {
        const result = await createOrganization(h.db(), userCtx(outsider), { name: `Kancelář ${String(index + 1)}` });
        if (!result.ok) {
          throw new Error(result.code);
        }
        created.push(result.value.orgId);
      }
      expect(await createOrganization(h.db(), userCtx(outsider), { name: "Šestá kancelář" })).toEqual({ ok: false, code: "QUOTA_EXCEEDED" });
      // A deleted organisation no longer counts.
      await h.owner().organization.delete({ where: { id: created.pop() ?? "" } });
      const again = await createOrganization(h.db(), userCtx(outsider), { name: "Nová pátá" });
      expect(again.ok).toBe(true);
      if (again.ok) {
        created.push(again.value.orgId);
      }
    } finally {
      await h.owner().organization.deleteMany({ where: { id: { in: created } } });
    }
  });
});

describe("storage self-check", () => {
  it("reads the database size through the maintenance function", async () => {
    expect(await databaseBytes(h.db())).toBeGreaterThan(MIB);
  });
});
