import { randomBytes, randomUUID } from "node:crypto";

import { describe, expect, it } from "vitest";

import { createSandbox } from "@/features/demo/server/sandbox";
import { createImport } from "@/features/imports/server/ingest";
import { createOrganization } from "@/features/orgs/server/organizations";
import { discardStatement, registerStatement } from "@/features/statements/server/files";
import type { OrgKind } from "@/server/db/generated/client";

import { FakeQueue } from "../support/bindings";
import { memberCtx, userCtx } from "../support/contexts";
import { qaInsurer, setupQaWorld } from "./support";
import { qaUser } from "./support-orgs";

/**
 * Tenant quotas (migrations tenant_quotas and storage_quotas; SEC-01/SEC-02,
 * SEC-25): live statement files, their bytes and the lines of live imports per
 * organisation kind (standard 1,000 / 200 MiB / 50,000; demo 200 / 50 MiB /
 * 90,000; sandbox 100 / 25 MiB / 25,000), three standard organisations and
 * one live sandbox per user. The standard tier and the basic per-user rules are covered in
 * `tests/integration/quotas.test.ts` and `sandbox.test.ts`; here: the demo
 * and sandbox tiers at their exact boundaries through the data layer, what
 * gives a slot back, per-organisation independence and concurrent requests.
 */

const h = setupQaWorld();
const MIB = 1024 * 1024;

function sha(): string {
  return randomBytes(32).toString("hex");
}

interface KindOrg {
  orgId: string;
  userId: string;
  insurerId: string;
  ctx: ReturnType<typeof memberCtx>;
}

/** An organisation of `kind` (created as the database owner) with its owner and one insurer. */
async function orgOfKind(kind: OrgKind): Promise<KindOrg> {
  const owner = h.owner();
  const userId = await qaUser(owner, "QA kvóty");
  const name = `QA ${kind} ${randomUUID().slice(0, 6)}`;
  const org = await owner.organization.create({
    data: { name, kind, createdById: userId, ...(kind === "sandbox" ? { expiresAt: new Date(Date.now() + 86_400_000) } : {}) },
  });
  const house = await owner.advisor.create({ data: { orgId: org.id, displayName: "Kancelář", isHouse: true } });
  const membership = await owner.membership.create({ data: { orgId: org.id, userId, role: "owner", advisorId: house.id } });
  const insurerId = await qaInsurer(owner, org.id);
  return { orgId: org.id, userId, insurerId, ctx: memberCtx(userId, org.id, "owner", { orgKind: kind, orgName: name, advisorId: house.id, membershipId: membership.id }) };
}

async function drop(org: KindOrg): Promise<void> {
  await h.owner().organization.deleteMany({ where: { id: org.orgId } });
  await h.owner().user.deleteMany({ where: { id: org.userId } });
}

/** `count` live statement files written as the owner (the trigger still counts them). */
async function storedFiles(org: KindOrg, count: number, sizeBytes = 100): Promise<string[]> {
  const rows = Array.from({ length: count }, () => {
    const id = randomUUID();
    return {
      id,
      orgId: org.orgId,
      insurerId: org.insurerId,
      period: new Date("2026-10-01T00:00:00Z"),
      status: "stored" as const,
      originalName: "stary.csv",
      fileKind: "csv" as const,
      contentType: "text/csv",
      sizeBytes,
      sha256: sha(),
      r2Key: `org/${org.orgId}/statements/${id}/x.csv`,
      uploadedById: org.userId,
    };
  });
  await h.owner().statementFile.createMany({ data: rows });
  return rows.map((row) => row.id);
}

function register(org: KindOrg, sizeBytes = 100, sha256 = sha()) {
  return registerStatement(h.db(), org.ctx, { orgId: org.orgId, insurerId: org.insurerId, period: "2026-11", originalName: "novy.csv", fileKind: "csv", sizeBytes, sha256 });
}

/** Live imports of one stored file each, as the owner. */
async function liveImports(org: KindOrg, rowCounts: number[], status: "ready" | "failed" = "ready"): Promise<string[]> {
  const files = await storedFiles(org, rowCounts.length);
  await h.owner().statementImport.createMany({
    data: rowCounts.map((rows, index) => ({
      orgId: org.orgId,
      insurerId: org.insurerId,
      fileId: files[index] ?? "",
      period: new Date("2026-10-01T00:00:00Z"),
      status,
      rulesVersion: 1,
      declaredRowCount: rows,
      declaredChunkCount: Math.ceil(rows / 2_000),
      declaredAmountMinor: 0n,
      idempotencyKey: randomUUID(),
      createdById: org.userId,
    })),
  });
  return files;
}

function importInput(org: KindOrg, fileId: string, rows: number) {
  return {
    orgId: org.orgId,
    fileId,
    mappingTemplateId: null,
    encoding: null,
    declaredRowCount: rows,
    declaredChunkCount: Math.ceil(rows / 2_000),
    declaredAmountMinor: 0,
    skippedRowCount: 0,
    idempotencyKey: randomUUID(),
  };
}

async function liveFileCount(orgId: string): Promise<number> {
  return h.owner().statementFile.count({ where: { orgId, status: { not: "discarded" } } });
}

describe("quotas: files per organisation kind", () => {
  it("sandbox: the 100th live file is accepted, the 101st answers QUOTA_EXCEEDED; a discard frees exactly one slot", async () => {
    const org = await orgOfKind("sandbox");
    try {
      await storedFiles(org, 99);
      const hundredth = await register(org);
      expect(hundredth).toMatchObject({ ok: true });
      expect(await liveFileCount(org.orgId)).toBe(100);
      expect(await register(org)).toEqual({ ok: false, code: "QUOTA_EXCEEDED" });
      expect(await liveFileCount(org.orgId)).toBe(100);
      // The same bytes again are not a new file: the existing one answers, no quota is spent.
      const first = await h.owner().statementFile.findFirstOrThrow({ where: { orgId: org.orgId, status: "stored" }, select: { id: true, sha256: true } });
      expect(await register(org, 100, first.sha256)).toMatchObject({ ok: true, value: { fileId: first.id, alreadyStored: true } });
      expect(await discardStatement(h.db(), org.ctx, { orgId: org.orgId, fileId: first.id })).toEqual({ ok: true, value: null });
      expect(await register(org)).toMatchObject({ ok: true });
      expect(await register(org)).toEqual({ ok: false, code: "QUOTA_EXCEEDED" });
      expect(await liveFileCount(org.orgId)).toBe(100);
    } finally {
      await drop(org);
    }
  });

  it("sandbox: bringing a discarded file back is refused at the limit, as a typed answer", async () => {
    const org = await orgOfKind("sandbox");
    try {
      const [old = ""] = await storedFiles(org, 1);
      const { sha256 } = await h.owner().statementFile.findUniqueOrThrow({ where: { id: old }, select: { sha256: true } });
      expect(await discardStatement(h.db(), org.ctx, { orgId: org.orgId, fileId: old })).toEqual({ ok: true, value: null });
      await storedFiles(org, 100);
      expect(await register(org, 100, sha256)).toEqual({ ok: false, code: "QUOTA_EXCEEDED" });
      expect(await h.owner().statementFile.findUniqueOrThrow({ where: { id: old }, select: { status: true } })).toEqual({ status: "discarded" });
    } finally {
      await drop(org);
    }
  });

  it("demo: 200 live files, the 201st refused", async () => {
    const org = await orgOfKind("demo");
    try {
      await storedFiles(org, 199);
      expect(await register(org)).toMatchObject({ ok: true });
      expect(await register(org)).toEqual({ ok: false, code: "QUOTA_EXCEEDED" });
      expect(await liveFileCount(org.orgId)).toBe(200);
    } finally {
      await drop(org);
    }
  });

  it("one organisation at its limit never blocks another, of any kind", async () => {
    const full = await orgOfKind("sandbox");
    const other = await orgOfKind("sandbox");
    try {
      await storedFiles(full, 100);
      expect(await register(full)).toEqual({ ok: false, code: "QUOTA_EXCEEDED" });
      expect(await register(other)).toMatchObject({ ok: true });
      const x = h.actors().manager;
      const inX = await registerStatement(h.db(), x, { orgId: h.world().orgX, insurerId: h.seed().insurers.x, period: "2026-11", originalName: "x.csv", fileKind: "csv", sizeBytes: 100, sha256: sha() });
      expect(inX).toMatchObject({ ok: true });
    } finally {
      await drop(full);
      await drop(other);
    }
  });
});

describe("quotas: bytes per organisation kind", () => {
  it("sandbox: exactly 25 MiB of live files is accepted, one byte more is refused; discarded bytes do not count", async () => {
    const org = await orgOfKind("sandbox");
    try {
      const [big = ""] = await storedFiles(org, 1, 15 * MIB);
      expect(await register(org, 10 * MIB + 1)).toEqual({ ok: false, code: "QUOTA_EXCEEDED" });
      expect(await register(org, 10 * MIB)).toMatchObject({ ok: true });
      expect(await register(org, 1)).toEqual({ ok: false, code: "QUOTA_EXCEEDED" });
      expect(await discardStatement(h.db(), org.ctx, { orgId: org.orgId, fileId: big })).toEqual({ ok: true, value: null });
      expect(await register(org, 15 * MIB)).toMatchObject({ ok: true });
      const live = await h.owner().statementFile.aggregate({ where: { orgId: org.orgId, status: { not: "discarded" } }, _sum: { sizeBytes: true } });
      expect(live._sum.sizeBytes).toBe(25 * MIB);
    } finally {
      await drop(org);
    }
  });

  it("demo: exactly 50 MiB accepted, one byte more refused", async () => {
    const org = await orgOfKind("demo");
    try {
      await storedFiles(org, 3, 15 * MIB);
      expect(await register(org, 5 * MIB)).toMatchObject({ ok: true });
      expect(await register(org, 1)).toEqual({ ok: false, code: "QUOTA_EXCEEDED" });
    } finally {
      await drop(org);
    }
  });
});

describe("quotas: lines of live imports per organisation kind", () => {
  it("sandbox: imports up to exactly 25,000 declared lines; failed and discarded imports give their lines back", async () => {
    const org = await orgOfKind("sandbox");
    try {
      await liveImports(org, [10_000, 10_000]);
      const [failed = ""] = await liveImports(org, [4_000], "failed");
      const [next = "", spare = ""] = await storedFiles(org, 2);
      // 20,000 live (the failed 4,000 do not count): 5,001 is one too many, 5,000 fits exactly.
      expect(await createImport(h.db(), org.ctx, importInput(org, next, 5_001))).toEqual({ ok: false, code: "QUOTA_EXCEEDED" });
      expect(await createImport(h.db(), org.ctx, importInput(org, next, 5_000))).toMatchObject({ ok: true });
      expect(await createImport(h.db(), org.ctx, importInput(org, spare, 1))).toEqual({ ok: false, code: "QUOTA_EXCEEDED" });
      // Discarding a statement (through the library) gives its import's lines back.
      const [ten = ""] = await h.owner().statementImport
        .findMany({ where: { orgId: org.orgId, declaredRowCount: 10_000 }, select: { fileId: true }, take: 1 })
        .then((rows) => rows.map((row) => row.fileId));
      expect(await discardStatement(h.db(), org.ctx, { orgId: org.orgId, fileId: ten })).toEqual({ ok: true, value: null });
      expect(await createImport(h.db(), org.ctx, importInput(org, spare, 10_000))).toMatchObject({ ok: true });
      const live = await h.owner().statementImport.aggregate({ where: { orgId: org.orgId, status: { notIn: ["discarded", "failed"] } }, _sum: { declaredRowCount: true } });
      expect(live._sum.declaredRowCount).toBe(25_000);
      expect(await h.owner().statementImport.count({ where: { orgId: org.orgId, fileId: failed, status: "failed" } })).toBe(1);
    } finally {
      await drop(org);
    }
  });

  it("demo: 90,000 lines accepted, the next one refused", async () => {
    const org = await orgOfKind("demo");
    try {
      await liveImports(org, [50_000, 39_999]);
      const [a = "", b = ""] = await storedFiles(org, 2);
      expect(await createImport(h.db(), org.ctx, importInput(org, a, 1))).toMatchObject({ ok: true });
      expect(await createImport(h.db(), org.ctx, importInput(org, b, 1))).toEqual({ ok: false, code: "QUOTA_EXCEEDED" });
    } finally {
      await drop(org);
    }
  });
});

describe("quotas: organisations per user", () => {
  it("counts only standard organisations the user created: sandboxes and memberships elsewhere are free", async () => {
    const userId = await qaUser(h.owner(), "QA zakladatel");
    const created: string[] = [];
    try {
      // A sandbox of theirs and a membership in org X do not count.
      const sandbox = await h.owner().organization.create({ data: { name: "Ukázka", kind: "sandbox", createdById: userId, expiresAt: new Date(Date.now() + 86_400_000) } });
      created.push(sandbox.id);
      await h.owner().membership.create({ data: { orgId: h.world().orgX, userId, role: "manager" } });
      for (let index = 0; index < 3; index += 1) {
        const result = await createOrganization(h.db(), userCtx(userId), { name: `Kancelář ${String(index + 1)}` });
        expect(result).toMatchObject({ ok: true });
        if (result.ok) {
          created.push(result.value.orgId);
        }
      }
      expect(await createOrganization(h.db(), userCtx(userId), { name: "Čtvrtá" })).toEqual({ ok: false, code: "QUOTA_EXCEEDED" });
      expect(await h.owner().organization.count({ where: { createdById: userId, kind: "standard" } })).toBe(3);
    } finally {
      await h.owner().organization.deleteMany({ where: { id: { in: created } } });
      await h.owner().membership.deleteMany({ where: { userId, orgId: h.world().orgX } });
      await h.owner().user.deleteMany({ where: { id: userId } });
    }
  });

  it("three requests at once at two organisations: exactly one is created", async () => {
    const userId = await qaUser(h.owner(), "QA souběh");
    try {
      for (let index = 0; index < 2; index += 1) {
        expect(await createOrganization(h.db(), userCtx(userId), { name: `Kancelář ${String(index + 1)}` })).toMatchObject({ ok: true });
      }
      const results = await Promise.all([1, 2, 3].map((n) => createOrganization(h.db(), userCtx(userId), { name: `Souběžná ${String(n)}` })));
      expect(results.filter((result) => result.ok)).toHaveLength(1);
      expect(results.filter((result) => !result.ok)).toEqual([
        { ok: false, code: "QUOTA_EXCEEDED" },
        { ok: false, code: "QUOTA_EXCEEDED" },
      ]);
      expect(await h.owner().organization.count({ where: { createdById: userId, kind: "standard" } })).toBe(3);
    } finally {
      await h.owner().organization.deleteMany({ where: { createdById: userId } });
      await h.owner().user.deleteMany({ where: { id: userId } });
    }
  });
});

describe("quotas: one live sandbox per user", () => {
  it("answers SANDBOX_EXISTS to the same user only; standard organisations are unaffected", async () => {
    const [first, second] = [await qaUser(h.owner(), "QA ukázka 1"), await qaUser(h.owner(), "QA ukázka 2")];
    const queue = new FakeQueue();
    try {
      expect(await createSandbox(h.db(), userCtx(first), queue.asBinding())).toMatchObject({ ok: true });
      expect(await createSandbox(h.db(), userCtx(first), queue.asBinding())).toEqual({ ok: false, code: "SANDBOX_EXISTS" });
      expect(await createSandbox(h.db(), userCtx(second), queue.asBinding())).toMatchObject({ ok: true });
      expect(await createOrganization(h.db(), userCtx(first), { name: "Skutečná kancelář" })).toMatchObject({ ok: true });
      expect(await h.owner().organization.count({ where: { createdById: first, kind: "sandbox" } })).toBe(1);
      // One seed job per sandbox created, none for the refusal.
      expect(queue.sent).toHaveLength(2);
    } finally {
      await h.owner().organization.deleteMany({ where: { createdById: { in: [first, second] } } });
      await h.owner().user.deleteMany({ where: { id: { in: [first, second] } } });
    }
  });

  it("two requests at once: one sandbox, one SANDBOX_EXISTS", async () => {
    const userId = await qaUser(h.owner(), "QA dvojklik");
    const queue = new FakeQueue();
    try {
      const results = await Promise.all([createSandbox(h.db(), userCtx(userId), queue.asBinding()), createSandbox(h.db(), userCtx(userId), queue.asBinding())]);
      expect(results.filter((result) => result.ok)).toHaveLength(1);
      expect(results.filter((result) => !result.ok)).toEqual([{ ok: false, code: "SANDBOX_EXISTS" }]);
      expect(await h.owner().organization.count({ where: { createdById: userId, kind: "sandbox" } })).toBe(1);
    } finally {
      await h.owner().organization.deleteMany({ where: { createdById: userId } });
      await h.owner().user.deleteMany({ where: { id: userId } });
    }
  });
});
