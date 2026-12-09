import { randomUUID } from "node:crypto";

import { lineContentHash, type LineKind } from "@/features/imports/schemas";
import type { PaymentFrequency, PrismaClient, ProductLine } from "@/server/db/generated/client";
import { type NormalizationRule, policyKey } from "@/shared/policy-key";

import { sha256Hex } from "./fixtures";

/**
 * A small book of one fictional insurer in org X, built with the owner role
 * so matching tests control every row: clients, policies, agreements and
 * imports whose lines carry the keys and hashes ingest would compute.
 */
export interface BookInsurer {
  insurerId: string;
  rules: NormalizationRule[];
}

export async function createInsurer(owner: PrismaClient, orgId: string, code: string, rules: NormalizationRule[] = []): Promise<BookInsurer> {
  const insurer = await owner.insurer.create({
    data: { orgId, name: `Test ${code} ${randomUUID().slice(0, 6)}`, shortCode: code, statementDayOfMonth: 5 },
  });
  for (const [index, rule] of rules.entries()) {
    await owner.normalizationRule.create({
      data: { orgId, insurerId: insurer.id, position: index + 1, op: rule.op, arg: rule.arg, createdById: await anyUser(owner, orgId) },
    });
  }
  return { insurerId: insurer.id, rules };
}

async function anyUser(owner: PrismaClient, orgId: string): Promise<string> {
  const membership = await owner.membership.findFirstOrThrow({ where: { orgId, role: "owner" }, select: { userId: true } });
  return membership.userId;
}

export interface AgreementInput {
  productLine: ProductLine;
  effectiveFrom: string;
  effectiveTo?: string;
  firstYearRateBp: number;
  renewalRateBp: number;
  acquisitionBp?: number;
  clawbackMethod?: "none" | "full_within" | "linear" | "zdpz_50_pro_rata";
  clawbackWindowMonths?: number;
}

export async function createAgreement(owner: PrismaClient, orgId: string, insurerId: string, input: AgreementInput): Promise<string> {
  const agreement = await owner.commissionAgreement.create({
    data: {
      orgId,
      insurerId,
      productLine: input.productLine,
      effectiveFrom: new Date(`${input.effectiveFrom}T00:00:00Z`),
      effectiveTo: input.effectiveTo === undefined ? null : new Date(`${input.effectiveTo}T00:00:00Z`),
      firstYearRateBp: input.firstYearRateBp,
      renewalRateBp: input.renewalRateBp,
      acquisitionBp: input.acquisitionBp ?? null,
      clawbackMethod: input.clawbackMethod ?? "none",
      clawbackWindowMonths: input.clawbackWindowMonths ?? null,
    },
  });
  return agreement.id;
}

export interface PolicyInput {
  number: string;
  clientName: string;
  advisorId: string;
  productLine?: ProductLine;
  start: string;
  end?: string;
  endReason?: "notice_client" | "non_payment" | "insured_event";
  frequency?: PaymentFrequency;
  premiumAnnualMinor: bigint;
  vehicleCount?: number;
}

export async function createPolicy(owner: PrismaClient, orgId: string, insurer: BookInsurer, input: PolicyInput): Promise<string> {
  const client = await owner.client.create({
    data: { orgId, advisorId: input.advisorId, kind: "person", displayName: input.clientName },
  });
  const start = new Date(`${input.start}T00:00:00Z`);
  const end = input.end === undefined ? null : new Date(`${input.end}T00:00:00Z`);
  const policy = await owner.policy.create({
    data: {
      orgId,
      clientId: client.id,
      insurerId: insurer.insurerId,
      advisorId: input.advisorId,
      productLine: input.productLine ?? "household",
      policyNumber: input.number,
      policyKey: policyKey(input.number, []),
      status: end === null ? "active" : "ended",
      termKind: "indefinite",
      startDate: start,
      endDate: end,
      endReason: input.endReason ?? (end === null ? null : "notice_client"),
      currentPeriodStart: start,
      currentPeriodEnd: new Date(Date.UTC(start.getUTCFullYear() + 1, start.getUTCMonth(), start.getUTCDate() - 1)),
      paymentFrequency: input.frequency ?? "monthly",
      premiumAnnualMinor: input.premiumAnnualMinor,
      vehicleCount: input.vehicleCount ?? 1,
    },
  });
  return policy.id;
}

export interface LineInput {
  number: string;
  amountMinor: bigint;
  kind?: LineKind;
  clientName?: string;
  lineDate?: string;
  premiumBaseMinor?: bigint;
}

export interface CreatedImport {
  importId: string;
  lineIds: string[];
}

/** A received import of `insurer` for `month` (`YYYY-MM-01`) with `lines`, keyed with the insurer's current rules. */
export async function createImportWithLines(
  owner: PrismaClient,
  orgId: string,
  createdById: string,
  insurer: BookInsurer,
  month: string,
  lines: LineInput[],
  status: "received" | "matching" = "matching",
): Promise<CreatedImport> {
  const period = new Date(`${month}T00:00:00Z`);
  const insurerRow = await owner.insurer.findUniqueOrThrow({ where: { id: insurer.insurerId }, select: { rulesVersion: true } });
  const sha = sha256Hex(randomUUID());
  const file = await owner.statementFile.create({
    data: {
      orgId,
      insurerId: insurer.insurerId,
      period,
      status: "stored",
      originalName: "test.csv",
      fileKind: "csv",
      contentType: "text/csv",
      sizeBytes: 10,
      sha256: sha,
      r2Key: `orgs/${orgId}/statements/${randomUUID()}`,
      uploadedById: createdById,
    },
  });
  const total = lines.reduce((sum, line) => sum + line.amountMinor, 0n);
  const created = await owner.statementImport.create({
    data: {
      orgId,
      insurerId: insurer.insurerId,
      fileId: file.id,
      period,
      status,
      rulesVersion: insurerRow.rulesVersion,
      declaredRowCount: lines.length,
      declaredChunkCount: 1,
      declaredAmountMinor: total,
      receivedRowCount: lines.length,
      amountTotalMinor: total,
      idempotencyKey: randomUUID(),
      createdById,
      completedAt: new Date(),
    },
  });
  const lineIds: string[] = [];
  for (const [index, line] of lines.entries()) {
    const key = policyKey(line.number, insurer.rules);
    const kind = line.kind ?? (line.amountMinor < 0n ? "clawback" : "renewal");
    const lineDate = line.lineDate ?? month;
    const row = await owner.statementLine.create({
      data: {
        orgId,
        importId: created.id,
        insurerId: insurer.insurerId,
        period,
        lineNo: index + 1,
        kind,
        policyNumberRaw: line.number,
        policyKey: key,
        clientNameRaw: line.clientName ?? null,
        lineDate: new Date(`${lineDate}T00:00:00Z`),
        premiumBaseMinor: line.premiumBaseMinor ?? null,
        amountMinor: line.amountMinor,
        contentHash: await lineContentHash(
          {
            kind,
            lineDate,
            amountMinor: Number(line.amountMinor),
            premiumBaseMinor: line.premiumBaseMinor === undefined ? null : Number(line.premiumBaseMinor),
            vehicleRef: null,
            monthsInForce: null,
          },
          key,
        ),
        raw: { Smlouva: line.number },
      },
    });
    lineIds.push(row.id);
  }
  return { importId: created.id, lineIds };
}
