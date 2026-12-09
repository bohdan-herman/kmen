import { randomUUID } from "node:crypto";

import type { PrismaClient } from "@/server/db/generated/client";

import { sha256Hex, type World } from "./fixtures";

/**
 * One or more rows in every tenant table of both organisations, created as the
 * owner (bypassing RLS) on top of a `World`. Labels say whose row it is:
 * `xA`/`xB` belong to advisor A's/B's book in org X, `x` is an org-wide row of
 * org X, `y` is org Y's row. The isolation specs state, per label, who may
 * read and write it.
 */
export interface Seed {
  advisorSplits: { xA: string; xB: string; y: string };
  insurers: { x: string; y: string };
  agreements: { x: string; y: string };
  clients: { xA: string; xB: string; y: string };
  policies: { xA: string; xB: string; y: string };
  statementFiles: { x: string; y: string };
  imports: { x: string; y: string };
  /** Keyed by import id (one chunk per import). */
  importChunks: { x: string; y: string };
  mappingTemplates: { x: string; y: string };
  normalizationRules: { x: string; y: string };
  lines: { xA: string; xB: string; y: string };
  /** `xAssignedToB`: advisor A's book, assigned to advisor B's user. */
  exceptions: { xA: string; xB: string; xAssignedToB: string; y: string };
  payoutSnapshots: { xA: string; xB: string; y: string };
  adjustments: { xA: string; xB: string; y: string };
  deadlineActions: { xA: string; xB: string; y: string };
  savedViews: { xOwnerPrivate: string; xOwnerShared: string; xA: string; y: string };
  auditEvents: { x: string; y: string };
  aiUsage: { x: string; y: string };
  jobRuns: { xOwner: string; xA: string; y: string };
  invitations: { x: string; y: string };
  /** X: issued by ownerX for advisorBX; Y: issued by ownerY (the owner client skips the issuing rule). */
  passwordResetLinks: { x: string; y: string };
}

interface OrgRefs {
  orgId: string;
  ownerId: string;
  periodId: string;
  insurerId: string;
  importId: string;
}

async function insurerAndImport(owner: PrismaClient, world: World, orgId: string, ownerId: string): Promise<OrgRefs> {
  const insurer = await owner.insurer.create({
    data: { orgId, name: "Test pojišťovna", shortCode: "TST", statementDayOfMonth: 10 },
  });
  const sha = sha256Hex(`file-${orgId}`);
  const file = await owner.statementFile.create({
    data: {
      orgId,
      insurerId: insurer.id,
      period: world.periodMonth,
      status: "stored",
      originalName: "provize.csv",
      fileKind: "csv",
      contentType: "text/csv",
      sizeBytes: 100,
      sha256: sha,
      r2Key: `org/${orgId}/statements/${sha}.csv`,
    },
  });
  const statementImport = await owner.statementImport.create({
    data: {
      orgId,
      insurerId: insurer.id,
      fileId: file.id,
      period: world.periodMonth,
      rulesVersion: 1,
      declaredRowCount: 2,
      declaredChunkCount: 1,
      declaredAmountMinor: 0n,
      idempotencyKey: randomUUID(),
      createdById: ownerId,
    },
  });
  return {
    orgId,
    ownerId,
    periodId: orgId === world.orgX ? world.periodX : world.periodY,
    insurerId: insurer.id,
    importId: statementImport.id,
  };
}

/** The rows of one advisor's book: client, policy, matched line, exception, payout and deadline. */
async function book(owner: PrismaClient, world: World, refs: OrgRefs, advisorId: string, n: number) {
  const { orgId, insurerId, importId, periodId, ownerId } = refs;
  const client = await owner.client.create({
    data: { orgId, advisorId, kind: "person", displayName: `Klient ${n}` },
  });
  const policy = await owner.policy.create({
    data: {
      orgId,
      clientId: client.id,
      insurerId,
      advisorId,
      productLine: "household",
      policyNumber: `P-${n}`,
      policyKey: `P${n}`,
      termKind: "indefinite",
      startDate: new Date("2025-01-01"),
      currentPeriodStart: new Date("2026-01-01"),
      currentPeriodEnd: new Date("2027-01-01"),
      paymentFrequency: "annual",
      premiumAnnualMinor: 1_200_00n,
    },
  });
  const line = await owner.statementLine.create({
    data: {
      orgId,
      importId,
      insurerId,
      period: world.periodMonth,
      lineNo: n,
      kind: "renewal",
      policyNumberRaw: `P-${n}`,
      policyKey: `P${n}`,
      amountMinor: 120_00n,
      contentHash: sha256Hex(`line-${orgId}-${n}`),
      raw: {},
      matchStatus: "matched",
      matchMethod: "normalized",
      policyId: policy.id,
      advisorId,
    },
  });
  const exception = await owner.exception.create({
    data: {
      orgId,
      importId,
      insurerId,
      period: world.periodMonth,
      kind: "amount_mismatch",
      groupKey: "amount_mismatch:TST",
      dedupeKey: `amount_mismatch:${line.id}`,
      lineId: line.id,
      policyId: policy.id,
      advisorId,
      detail: {},
    },
  });
  const [split, snapshot, adjustment, deadline] = await Promise.all([
    owner.advisorSplit.create({ data: { orgId, advisorId, splitBp: 5000, effectiveFrom: new Date("2026-01-01") } }),
    owner.payoutSnapshot.create({
      data: {
        orgId,
        periodId,
        advisorId,
        grossCommissionMinor: 120_00n,
        clawbacksMinor: 0n,
        adjustmentsMinor: 0n,
        splitBp: 5000,
        advisorShareMinor: 60_00n,
        lineCount: 1,
      },
    }),
    owner.adjustment.create({
      data: { orgId, periodId, advisorId, amountMinor: 10_00n, reason: "Oprava", createdById: ownerId },
    }),
    owner.deadlineAction.create({
      data: {
        orgId,
        kind: "renewal_notice",
        subjectKey: `policy:${policy.id}:2027-01-01`,
        dueOn: new Date("2026-11-20"),
        policyId: policy.id,
        advisorId,
      },
    }),
  ]);
  return { client, policy, line, exception, split, snapshot, adjustment, deadline };
}

async function orgWideRows(owner: PrismaClient, refs: OrgRefs) {
  const { orgId, insurerId, importId, ownerId } = refs;
  const [agreement, chunk, template, rule, audit, usage, job, invitation] = await Promise.all([
    owner.commissionAgreement.create({
      data: {
        orgId,
        insurerId,
        productLine: "household",
        effectiveFrom: new Date("2026-01-01"),
        firstYearRateBp: 1000,
        renewalRateBp: 500,
        clawbackMethod: "none",
      },
    }),
    owner.importChunk.create({
      data: { importId, chunkIndex: 0, orgId, rowCount: 2, amountMinor: 0n, sha256: sha256Hex(`chunk-${importId}`) },
    }),
    owner.mappingTemplate.create({ data: { orgId, insurerId, name: "Výchozí", spec: {}, createdById: ownerId } }),
    owner.normalizationRule.create({
      data: { orgId, insurerId, position: 1, op: "strip_prefix", arg: "LP-", createdById: ownerId },
    }),
    owner.auditEvent.create({ data: { orgId, actorId: ownerId, action: "org.create", subjectType: "organization" } }),
    owner.aiUsage.create({
      data: {
        orgId,
        userId: ownerId,
        feature: "mapping_suggestion",
        model: "test-model",
        inputTokens: 1,
        outputTokens: 1,
        costMicroUsd: 1n,
        stopReason: "end_turn",
        latencyMs: 1,
      },
    }),
    owner.jobRun.create({
      data: { orgId, type: "match_import", idempotencyKey: `match:${importId}`, actorUserId: ownerId, payload: {} },
    }),
    owner.invitation.create({
      data: {
        orgId,
        tokenHash: sha256Hex(randomUUID()),
        role: "manager",
        createdById: ownerId,
        expiresAt: new Date(Date.now() + 7 * 24 * 3600 * 1000),
      },
    }),
  ]);
  return { agreement, chunk, template, rule, audit, usage, job, invitation };
}

export async function seedDomain(owner: PrismaClient, world: World): Promise<Seed> {
  const [refsX, refsY] = await Promise.all([
    insurerAndImport(owner, world, world.orgX, world.ownerX),
    insurerAndImport(owner, world, world.orgY, world.ownerY),
  ]);
  // Payout snapshots are accepted only while their period is closing (migration
  // ledger_close); the fixture's periods stay open for every other table.
  const periods = { id: { in: [world.periodX, world.periodY] } };
  await owner.period.updateMany({ where: periods, data: { status: "closing" } });
  const a = await book(owner, world, refsX, world.advisorIdA, 1);
  const b = await book(owner, world, refsX, world.advisorIdB, 2);
  const y = await book(owner, world, refsY, world.houseY, 1);
  await owner.period.updateMany({ where: periods, data: { status: "open" } });
  const [wideX, wideY] = await Promise.all([orgWideRows(owner, refsX), orgWideRows(owner, refsY)]);

  const assignedToB = await owner.exception.create({
    data: {
      orgId: world.orgX,
      importId: refsX.importId,
      insurerId: refsX.insurerId,
      period: world.periodMonth,
      kind: "missing_payment",
      groupKey: "missing_payment:TST",
      dedupeKey: `missing_payment:${a.policy.id}:2026-11`,
      policyId: a.policy.id,
      advisorId: world.advisorIdA,
      assigneeId: world.advisorBX,
      detail: {},
    },
  });
  const view = (orgId: string, userId: string, name: string, isShared: boolean) =>
    owner.savedView.create({ data: { orgId, userId, screen: "book", name, state: {}, isShared } }).then((row) => row.id);
  const [xOwnerPrivate, xOwnerShared, xA, yView] = await Promise.all([
    view(world.orgX, world.ownerX, "Moje", false),
    view(world.orgX, world.ownerX, "Sdílené", true),
    view(world.orgX, world.advisorX, "Poradce", false),
    view(world.orgY, world.ownerY, "Y", true),
  ]);
  const resetLink = (orgId: string, userId: string, issuedById: string) =>
    owner.passwordResetLink
      .create({ data: { orgId, userId, issuedById, tokenHash: sha256Hex(randomUUID()), expiresAt: new Date(Date.now() + 3_600_000) } })
      .then((row) => row.id);
  const [resetX, resetY] = await Promise.all([
    resetLink(world.orgX, world.advisorBX, world.ownerX),
    resetLink(world.orgY, world.outsider, world.ownerY),
  ]);
  const advisorJob = await owner.jobRun.create({
    data: {
      orgId: world.orgX,
      type: "rematch_insurer",
      idempotencyKey: `rematch:${refsX.insurerId}:${randomUUID()}`,
      actorUserId: world.advisorX,
      payload: {},
    },
  });

  return {
    advisorSplits: { xA: a.split.id, xB: b.split.id, y: y.split.id },
    insurers: { x: refsX.insurerId, y: refsY.insurerId },
    agreements: { x: wideX.agreement.id, y: wideY.agreement.id },
    clients: { xA: a.client.id, xB: b.client.id, y: y.client.id },
    policies: { xA: a.policy.id, xB: b.policy.id, y: y.policy.id },
    statementFiles: {
      x: (await owner.statementImport.findUniqueOrThrow({ where: { id: refsX.importId } })).fileId,
      y: (await owner.statementImport.findUniqueOrThrow({ where: { id: refsY.importId } })).fileId,
    },
    imports: { x: refsX.importId, y: refsY.importId },
    importChunks: { x: wideX.chunk.importId, y: wideY.chunk.importId },
    mappingTemplates: { x: wideX.template.id, y: wideY.template.id },
    normalizationRules: { x: wideX.rule.id, y: wideY.rule.id },
    lines: { xA: a.line.id, xB: b.line.id, y: y.line.id },
    exceptions: { xA: a.exception.id, xB: b.exception.id, xAssignedToB: assignedToB.id, y: y.exception.id },
    payoutSnapshots: { xA: a.snapshot.id, xB: b.snapshot.id, y: y.snapshot.id },
    adjustments: { xA: a.adjustment.id, xB: b.adjustment.id, y: y.adjustment.id },
    deadlineActions: { xA: a.deadline.id, xB: b.deadline.id, y: y.deadline.id },
    savedViews: { xOwnerPrivate, xOwnerShared, xA, y: yView },
    auditEvents: { x: wideX.audit.id, y: wideY.audit.id },
    aiUsage: { x: wideX.usage.id, y: wideY.usage.id },
    jobRuns: { xOwner: wideX.job.id, xA: advisorJob.id, y: wideY.job.id },
    invitations: { x: wideX.invitation.id, y: wideY.invitation.id },
    passwordResetLinks: { x: resetX, y: resetY },
  };
}
