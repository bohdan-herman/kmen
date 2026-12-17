import { commissionMinor } from "@/shared/commission";

/**
 * Advisor payout arithmetic (ADR 0010, 04-screens §9.2): the advisor's split
 * of the period's net commission (commission minus clawbacks), rounded once,
 * plus the period's adjustments, which are payout corrections and are not
 * split again. The SQL in `server/totals.ts` computes the same with
 * `app.commission_minor`; the snapshot stores every input so a payout can be
 * recomputed from it.
 */

export interface PayoutInputs {
  grossCommissionMinor: bigint;
  /** Clawback lines; negative. */
  clawbacksMinor: bigint;
  adjustmentsMinor: bigint;
  splitBp: number;
}

export function advisorShareMinor(inputs: PayoutInputs): bigint {
  return commissionMinor(inputs.grossCommissionMinor + inputs.clawbacksMinor, inputs.splitBp) + inputs.adjustmentsMinor;
}

/** `"1 500,00"`, `"-42,5"`, `"1500.00"` → haléře; null for anything else (at most two decimals). */
export function parseAmountInput(text: string): number | null {
  const compact = text.replace(/[\s ]/g, "").replace(/Kč$/i, "");
  const match = /^(-|−)?(\d{1,10})(?:[,.](\d{1,2}))?$/.exec(compact);
  if (match === null) {
    return null;
  }
  const [, sign, whole = "0", fraction = ""] = match;
  const minor = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return sign === undefined ? minor : -minor;
}

/** `60` · `55,5` · `55.25` (percent) → basis points; null outside 0–100 or with more than two decimals. */
export function parseSplitPercent(text: string): number | null {
  const match = /^(\d{1,3})(?:[,.](\d{1,2}))?$/.exec(text.trim().replace(/\s*%$/, ""));
  if (match === null) {
    return null;
  }
  const bp = Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
  return bp <= 10_000 ? bp : null;
}
