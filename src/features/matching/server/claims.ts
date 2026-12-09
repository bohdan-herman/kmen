import "server-only";

import { recordAudit } from "@/server/audit";
import type { MemberContext } from "@/server/auth/context";
import type { Db } from "@/server/db/client";
import { withUserTx } from "@/server/db/tx";
import { fail, ok, type Result } from "@/server/errors";
import { type ApiDeps, gateManager, orgIdParam } from "@/server/http/api-gate";
import { contentDisposition, errorResponse, NO_STORE } from "@/server/http/responses";
import { type CsvCell, minorToCsv, toCsv } from "@/shared/csv-safe";

import { claimExportQuery } from "../schemas";

/**
 * The claim list (US-24, 04-screens §6): exceptions of one insurer and
 * period resolved as "claim raised", exported as CSV for the insurer. There
 * is no claims table — the resolution is the claim. Cells are formula-safe
 * (T-OUT-02); the export is audited without its contents. The CSV is in
 * Czech: it goes to a Czech insurer whatever the manager's UI language.
 */

const HEADER = ["Pojišťovna", "Období", "Číslo smlouvy", "Klient", "Druh", "Očekáváno", "Vyplaceno", "Rozdíl", "Poznámka"] as const;

const KIND_LABEL: Readonly<Record<string, string>> = {
  missing_payment: "chybějící platba",
  amount_mismatch: "jiná částka",
  unexpected_clawback: "nečekané storno",
  unknown_policy: "neznámá smlouva",
  suggested_match: "návrh spárování",
  duplicate_line: "duplicitní řádek",
};

/** Above this the export refuses: a claim list is a working document, not a data dump. */
const MAX_ROWS = 5_000;

export interface ClaimCsv {
  fileName: string;
  body: string;
  rows: number;
}

function money(value: bigint | null): CsvCell {
  return value === null ? null : minorToCsv(Number(value));
}

export async function exportClaims(db: Db, member: MemberContext, input: unknown): Promise<Result<ClaimCsv>> {
  const parsed = claimExportQuery.safeParse(input);
  if (!parsed.success) {
    return fail("VALIDATION");
  }
  if (parsed.data.orgId !== member.orgId || member.role === "advisor") {
    return fail("NOT_FOUND");
  }
  const { insurerId, period } = parsed.data;
  return withUserTx(db, member, async (tx): Promise<Result<ClaimCsv>> => {
    const insurer = await tx.insurer.findFirst({ where: { id: insurerId, orgId: member.orgId }, select: { shortCode: true, name: true } });
    if (insurer === null) {
      return fail("NOT_FOUND");
    }
    const claims = await tx.exception.findMany({
      where: { orgId: member.orgId, insurerId, period: new Date(`${period}-01T00:00:00Z`), status: "resolved", resolution: "claim_raised" },
      orderBy: [{ kind: "asc" }, { id: "asc" }],
      take: MAX_ROWS + 1,
      select: {
        kind: true,
        expectedAmountMinor: true,
        actualAmountMinor: true,
        amountDeltaMinor: true,
        note: true,
        line: { select: { policyNumberRaw: true, clientNameRaw: true } },
        policy: { select: { policyNumber: true, client: { select: { displayName: true } } } },
      },
    });
    if (claims.length > MAX_ROWS) {
      return fail("PAYLOAD_TOO_LARGE");
    }
    const rows: CsvCell[][] = claims.map((claim) => [
      insurer.name,
      period,
      claim.policy?.policyNumber ?? claim.line?.policyNumberRaw ?? null,
      claim.policy?.client.displayName ?? claim.line?.clientNameRaw ?? null,
      KIND_LABEL[claim.kind] ?? claim.kind,
      money(claim.expectedAmountMinor),
      money(claim.actualAmountMinor),
      money(claim.amountDeltaMinor),
      claim.note,
    ]);
    await recordAudit(tx, member, { action: "claims.export", subjectType: "insurer", subjectId: insurerId, detail: { period, rows: rows.length } });
    return ok({ fileName: `reklamace-${insurer.shortCode.toLowerCase()}-${period}.csv`, body: toCsv(HEADER, rows), rows: rows.length });
  });
}

/** `GET /api/exports/claims?orgId&insurerId&period`: managers only, an attachment that is never cached. */
export async function handleClaimExport(request: Request, deps: ApiDeps): Promise<Response> {
  const gate = await gateManager(request, deps, orgIdParam(request));
  if (!gate.ok) {
    return gate.response;
  }
  const params = new URL(request.url).searchParams;
  const result = await exportClaims(deps.db, gate.member, {
    orgId: params.get("orgId"),
    insurerId: params.get("insurerId"),
    period: params.get("period"),
  });
  if (!result.ok) {
    return errorResponse(result.code);
  }
  return new Response(result.value.body, {
    headers: {
      ...NO_STORE,
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": contentDisposition(result.value.fileName),
      "X-Content-Type-Options": "nosniff",
    },
  });
}
