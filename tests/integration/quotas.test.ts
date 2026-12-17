import { randomBytes, randomUUID } from "node:crypto";

import { describe, expect, it } from "vitest";

import { createImport } from "@/features/imports/server/ingest";
import { createOrganization } from "@/features/orgs/server/organizations";
import { registerStatement } from "@/features/statements/server/files";
import { enterUserRole, type Tx, withUserTx } from "@/server/db/tx";
import { expectedDbError } from "@/server/errors";
import { databaseBytes } from "@/server/jobs/maintenance";

import { memberCtx, userCtx } from "../support/contexts";
import { sqlStateOf } from "../support/errors";
import { setupIsolationWorld } from "../support/isolation";

/**
 * Tenant quotas (security review M9, SEC-01; T-DOS-02, T-IN-02): limits on
 * live statement files, their bytes and the lines of live imports per
 * organisation, and on organisations per user, all enforced in the database
 * (migrations tenant_quotas and storage_quotas), so no code path can skip
 * them. The standard tier is tested: 1,000 files, 200 MiB, 50,000 lines;
 * 3 organisations and 100,000 lines per user; and the global storage guard
 * (SEC-25, ADR 0022).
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
    // 49,990 lines already live in three imports.
    await h.owner().statementImport.createMany({
      data: [
        [a, 20_000],
        [b, 20_000],
        [c, 9_990],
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
    // Fill the organisation to 8 MiB below 200 MiB with files of at most 15 MiB: 8 MiB more fits, 9 MiB does not.
    const live = await h.owner().statementFile.aggregate({ where: { orgId: orgY, status: { not: "discarded" } }, _sum: { sizeBytes: true } });
    const remaining = 200 * MIB - (live._sum.sizeBytes ?? 0) - 8 * MIB;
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
  it("lets a user create at most three standard organisations", async () => {
    const { outsider } = h.world();
    const created: string[] = [];
    try {
      for (let index = 0; index < 3; index += 1) {
        const result = await createOrganization(h.db(), userCtx(outsider), { name: `Kancelář ${String(index + 1)}` });
        if (!result.ok) {
          throw new Error(result.code);
        }
        created.push(result.value.orgId);
      }
      expect(await createOrganization(h.db(), userCtx(outsider), { name: "Čtvrtá kancelář" })).toEqual({ ok: false, code: "QUOTA_EXCEEDED" });
      // A deleted organisation no longer counts.
      await h.owner().organization.delete({ where: { id: created.pop() ?? "" } });
      const again = await createOrganization(h.db(), userCtx(outsider), { name: "Nová třetí" });
      expect(again.ok).toBe(true);
      if (again.ok) {
        created.push(again.value.orgId);
      }
    } finally {
      await h.owner().organization.deleteMany({ where: { id: { in: created } } });
    }
  });

  it("bounds the lines of all organisations one user created together (100,000)", async () => {
    const { outsider } = h.world();
    const created: string[] = [];
    try {
      for (const name of ["Řádky jedna", "Řádky dvě", "Řádky tři"]) {
        const result = await createOrganization(h.db(), userCtx(outsider), { name });
        if (!result.ok) {
          throw new Error(result.code);
        }
        created.push(result.value.orgId);
      }
      const [first = "", second = "", third = ""] = created;
      const filesOf = async (orgId: string, count: number) => {
        const insurer = await h.owner().insurer.create({ data: { orgId, name: "Pojišťovna Kvóta", shortCode: "KVO", statementDayOfMonth: 10 }, select: { id: true } });
        const ids = Array.from({ length: count }, () => randomUUID());
        await h.owner().statementFile.createMany({
          data: ids.map((id) => ({ id, orgId, insurerId: insurer.id, period: new Date("2026-10-01T00:00:00Z"), status: "stored" as const, originalName: "kvota.csv", fileKind: "csv" as const, contentType: "text/csv", sizeBytes: 1_000, sha256: sha(), r2Key: `org/${orgId}/statements/${id}/x.csv`, uploadedById: outsider })),
        });
        return { insurerId: insurer.id, fileIds: ids };
      };
      const one = await filesOf(first, 1);
      const two = await filesOf(second, 1);
      const three = await filesOf(third, 1);
      // 50,000 lines in the first organisation and 40,000 in the second: the third has 50,000 of its own, the user 10,000.
      await h.owner().statementImport.createMany({
        data: [
          [first, one.insurerId, one.fileIds[0] ?? "", 50_000],
          [second, two.insurerId, two.fileIds[0] ?? "", 40_000],
        ].map(([orgId, insurerId, fileId, rows]) => ({
          orgId: String(orgId),
          insurerId: String(insurerId),
          fileId: String(fileId),
          period: new Date("2026-10-01T00:00:00Z"),
          status: "ready" as const,
          rulesVersion: 1,
          declaredRowCount: Number(rows),
          declaredChunkCount: Math.ceil(Number(rows) / 2_000),
          declaredAmountMinor: 0n,
          idempotencyKey: randomUUID(),
          createdById: outsider,
        })),
      });
      const input = (rows: number) => ({
        orgId: third,
        fileId: three.fileIds[0] ?? "",
        mappingTemplateId: null,
        encoding: null,
        declaredRowCount: rows,
        declaredChunkCount: Math.ceil(rows / 2_000),
        declaredAmountMinor: 0,
        skippedRowCount: 0,
        idempotencyKey: randomUUID(),
      });
      const owner = memberCtx(outsider, third, "owner");
      expect(await createImport(h.db(), owner, input(10_001))).toEqual({ ok: false, code: "QUOTA_EXCEEDED" });
      expect(await createImport(h.db(), owner, input(10_000))).toMatchObject({ ok: true });
    } finally {
      await h.owner().organization.deleteMany({ where: { id: { in: created } } });
    }
  });
});

describe("global storage guard (SEC-25)", () => {
  it("refuses a new import once the database and the import's worst case pass 80 % of the plan", async () => {
    const { managerX, orgX } = h.world();
    const [fileId = ""] = await storedFiles(orgX, [1_000]);
    const insert = (tx: Tx) =>
      tx.statementImport.create({
        data: { orgId: orgX, insurerId: h.seed().insurers.x, fileId, period: new Date("2026-10-01T00:00:00Z"), rulesVersion: 1, declaredRowCount: 1, declaredChunkCount: 1, declaredAmountMinor: 0n, idempotencyKey: randomUUID(), createdById: managerX },
        select: { id: true },
      });
    /** Shrinks the plan inside one transaction (rolled back), then inserts as the manager under RLS. */
    const withPlan = (planBytes: bigint) =>
      withUserTx(h.owner(), memberCtx(managerX, orgX, "manager"), async (tx) => {
        const size = await tx.$queryRaw<{ bytes: bigint }[]>`SELECT pg_database_size(current_database()) AS bytes`;
        const plan = planBytes < 0n ? (size[0]?.bytes ?? 0n) * 2n : planBytes;
        await tx.$executeRaw`RESET ROLE`;
        await tx.$executeRaw`SELECT set_config('kmen.test_plan_bytes', ${String(plan)}, true)`;
        await tx.$executeRaw`CREATE OR REPLACE FUNCTION app.storage_plan_bytes() RETURNS bigint LANGUAGE sql STABLE SET search_path = '' AS $$ SELECT current_setting('kmen.test_plan_bytes')::bigint $$`;
        await enterUserRole(tx);
        await insert(tx);
        throw new Error("rolled back");
      });
    try {
      // The database is far above 80 % of a 1 MiB plan: refused.
      await expect(withPlan(1_048_576n)).rejects.toThrow(/quota exceeded: storage/);
      // At twice the current size there is room for one line: accepted (then rolled back).
      await expect(withPlan(-1n)).rejects.toThrow("rolled back");
    } finally {
      await h.owner().statementFile.deleteMany({ where: { id: fileId } });
    }
  });

  it("maps the storage refusal to QUOTA_EXCEEDED", () => {
    expect(expectedDbError({ originalCode: "54000", originalMessage: "quota exceeded: storage" })).toBe("QUOTA_EXCEEDED");
  });
});

describe("storage self-check", () => {
  it("reads the database size through the maintenance function", async () => {
    expect(await databaseBytes(h.db())).toBeGreaterThan(MIB);
  });
});
