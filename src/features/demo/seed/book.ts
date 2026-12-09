import type { InsurerCode } from "./insurers.ts";
import { COMPANY_FORMS, COMPANY_WORDS, FIRST_NAMES_FEMALE, FIRST_NAMES_MALE, PLATE_LETTERS, SURNAMES } from "./names.ts";
import { createRandom, type Random, seedFor } from "./random.ts";

/**
 * Synthetic statement lines of one insurer for one month — the content the
 * format writers (statements.ts) print in each insurer's layout. Amounts are
 * whole haléře; clawbacks are negative.
 */
export type SeedKind = "acquisition" | "renewal" | "clawback";

export interface SeedLine {
  /** As the insurer prints it (`VL/2023/004512`, `SK 1234567 01`…). */
  policyNumber: string;
  /** `Příjmení Jméno` or a company. */
  clientName: string;
  /** Product code (`POV`, `HAV`…). */
  product: string;
  kind: SeedKind;
  /** ISO date inside the statement month (or the month before, for re-sent lines). */
  lineDate: string;
  premiumMinor: number;
  amountMinor: number;
  monthsInForce?: number;
  /** Fleet lines: the vehicle's plate. */
  vehicleRef?: string;
}

export interface LineOptions {
  seed: number;
  /** `2026-11`: the statement month. */
  month: string;
  count: number;
  /** Lipová's changed export in the waiting month (docs/04 §3): `LP-0012345`. */
  lipovaPrefix?: boolean;
}

/** Product codes per sheet of Jiskra's workbook, and the general mix. */
export const PRODUCTS = {
  Auto: ["POV", "HAV"],
  Majetek: ["DOM", "MAJ", "ODP", "PODN"],
  Život: ["ZIV", "URAZ"],
} as const;

const NON_LIFE = ["POV", "POV", "POV", "HAV", "DOM", "DOM", "MAJ", "ODP", "PODN", "CEST", "URAZ"] as const;

function pad(value: number, length: number): string {
  return String(value).padStart(length, "0");
}

function policyNumber(code: InsurerCode, random: Random, options: LineOptions): string {
  const year = random.int(2020, 2026);
  switch (code) {
    case "LIP":
      return `${options.lipovaPrefix === true ? "LP-" : ""}${pad(random.int(1, 9_999_999), 7)}`;
    case "VLT":
      return `VL/${year}/${pad(random.int(1, 999_999), 6)}`;
    case "ROS":
      return `R-77${pad(random.int(0, 999_999), 6)}`;
    case "HOR":
      return pad(random.int(1, 9_999_999), 10);
    case "BRZ":
      return `BZ-${year}-${pad(random.int(1, 9_999), 4)}`;
    case "JIS":
      return `J${pad(random.int(1, 999_999), 6)}`;
    case "MLY":
      return `${pad(random.int(100, 999), 3)}-${pad(random.int(0, 999), 3)}-${pad(random.int(0, 999), 3)}`;
    case "SKA":
      return `SK ${pad(random.int(1, 9_999_999), 7)} ${pad(random.int(1, 99), 2)}`;
    case "LED":
      return `${pad(random.int(1_000_000, 9_999_999), 7)}-${random.pick(["K", "L", "M", "X"])}`;
    case "SED":
      return `SL${pad(random.int(1, 99_999_999), 8)}`;
    case "PRI":
      return `P ${year} ${pad(random.int(1, 999_999), 6)}`;
  }
}

function clientName(random: Random): string {
  if (random.chance(0.17)) {
    return `${random.pick(COMPANY_WORDS)} ${random.pick(COMPANY_FORMS)}`;
  }
  const [male, female] = random.pick(SURNAMES);
  return random.chance(0.5) ? `${male} ${random.pick(FIRST_NAMES_MALE)}` : `${female} ${random.pick(FIRST_NAMES_FEMALE)}`;
}

function plate(random: Random): string {
  return `${random.int(1, 9)}${random.pick(PLATE_LETTERS)}${random.pick(PLATE_LETTERS)} ${pad(random.int(0, 9_999), 4)}`;
}

function product(code: InsurerCode, random: Random): string {
  if (code === "SED") {
    return "ZIV";
  }
  if (code === "SKA") {
    return random.pick(["POV", "HAV"]);
  }
  if (code === "JIS") {
    return random.pick([...PRODUCTS.Auto, ...PRODUCTS.Majetek, ...PRODUCTS.Život]);
  }
  return random.pick(NON_LIFE);
}

function kindFor(code: InsurerCode, random: Random): SeedKind {
  const roll = random.next();
  if (code === "SED") {
    return roll < 0.15 ? "acquisition" : roll < 0.95 ? "renewal" : "clawback";
  }
  return roll < 0.04 ? "acquisition" : roll < 0.98 ? "renewal" : "clawback";
}

function dateIn(month: string, random: Random): string {
  return `${month}-${pad(random.int(1, 28), 2)}`;
}

function previousMonth(month: string): string {
  const [year, monthNumber] = month.split("-").map(Number) as [number, number];
  return monthNumber === 1 ? `${year - 1}-12` : `${year}-${pad(monthNumber - 1, 2)}`;
}

/** `round(premium × bp / 10 000)`, half away from zero (docs/04 §2). */
function commission(premiumMinor: number, rateBp: number): number {
  return Math.round((premiumMinor * rateBp) / 10_000);
}

function line(code: InsurerCode, random: Random, options: LineOptions, number: string, client: string, vehicleRef?: string): SeedLine {
  const kind = kindFor(code, random);
  const productCode = product(code, random);
  const premiumMinor = random.int(250, 6_000) * 100 + random.pick([0, 0, 50, 25, 90]);
  const rateBp = kind === "acquisition" ? (code === "SED" ? 9_000 : random.int(1_200, 2_000)) : random.int(300, 1_500);
  const amount = commission(code === "SED" && kind === "acquisition" ? premiumMinor * 12 : premiumMinor, rateBp);
  // Přístav re-sends some of last month's lines (docs/04 §4).
  const resent = code === "PRI" && random.chance(0.09);
  return {
    policyNumber: number,
    clientName: client,
    product: productCode,
    kind,
    lineDate: dateIn(resent ? previousMonth(options.month) : options.month, random),
    premiumMinor,
    amountMinor: kind === "clawback" ? -Math.max(amount, 100) : Math.max(amount, 1),
    ...(code === "SED" ? { monthsInForce: kind === "acquisition" ? 0 : random.int(1, 120) } : {}),
    ...(vehicleRef === undefined ? {} : { vehicleRef }),
  };
}

/** `count` lines of `code`'s statement for `month`, deterministic in `seed`. */
export function statementLines(code: InsurerCode, options: LineOptions): SeedLine[] {
  const random = createRandom(seedFor(options.seed, `${code}:${options.month}`));
  const lines: SeedLine[] = [];
  while (lines.length < options.count) {
    const number = policyNumber(code, random, options);
    const client = clientName(random);
    // Skalní: fleet policies, one line per vehicle (docs/04 §4).
    const vehicles = code === "SKA" ? (random.chance(0.2) ? random.int(15, 40) : 1) : 0;
    if (vehicles === 0) {
      lines.push(line(code, random, options, number, client));
      continue;
    }
    for (let v = 0; v < vehicles && lines.length < options.count; v += 1) {
      lines.push(line(code, random, options, number, client, plate(random)));
    }
  }
  return lines;
}
