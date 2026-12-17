import { sha256Hex } from "@/shared/sha256";

import type { LineKind } from "./mapping-spec";

/**
 * The business fields that make two statement lines the same line: the
 * matching job flags a line whose hash was already seen in an earlier import
 * of the insurer as a duplicate (ADR 0009 step 3). Ingest computes it with
 * the policy key of the rules in force; a rule change recomputes both.
 */
export interface LineIdentity {
  kind: LineKind;
  /** `YYYY-MM-DD` or null. */
  lineDate: string | null;
  amountMinor: number;
  premiumBaseMinor: number | null;
  vehicleRef: string | null;
  monthsInForce: number | null;
}

export async function lineContentHash(line: LineIdentity, policyKey: string): Promise<string> {
  return sha256Hex(JSON.stringify([policyKey, line.kind, line.lineDate, line.amountMinor, line.premiumBaseMinor, line.vehicleRef, line.monthsInForce]));
}
