import {
  commissionMinor,
  firstYearInstalments,
  instalmentDue,
  instalmentMinor,
  linearClawbackMinor,
  monthIndex,
  monthsBetween,
  type PaymentFrequency,
  startedMonths,
  zdpzClawbackMinor,
} from "../../../shared/commission.ts";
import { policyKey } from "../../../shared/policy-key.ts";
import type { SeedLine } from "./book.ts";
import { INSURER_CODES, INSURERS, type InsurerCode } from "./insurers.ts";
import { COMPANY_FORMS, FIRST_NAMES_FEMALE, FIRST_NAMES_MALE, PLATE_LETTERS, SURNAMES } from "./names.ts";
import { createRandom, type Random, seedFor } from "./random.ts";

/**
 * The demo brokerage's book (docs/04 §3): advisors, clients, policies and
 * commission agreements, and the clean statement lines every month of it
 * produces. Deterministic in `seed` and `anchor` (the waiting month): the
 * same inputs give the same book on every machine.
 *
 * Every amount is computed with the TypeScript twins of the matching SQL
 * (src/shared/commission.ts), so a clean month matches without a single
 * exception: each instalment due has its line at the agreed rate, and each
 * clawback returns exactly what the agreement's method says.
 */

export const DEMO_SEED = 20_261_209;

export const PRODUCT_LINES = ["motor_liability", "motor_hull", "household", "property", "liability", "business", "travel", "accident", "life"] as const;
export type ProductLine = (typeof PRODUCT_LINES)[number];
export type ClawbackMethod = "none" | "full_within" | "linear" | "zdpz_50_pro_rata";
export type EndReason = "notice_client" | "non_payment" | "vehicle_deregistered" | "ownership_change" | "insured_event";
export type TermKind = "indefinite" | "fixed_auto_renew";

export const PRODUCT_CODES: Readonly<Record<ProductLine, string>> = {
  motor_liability: "POV",
  motor_hull: "HAV",
  household: "DOM",
  property: "MAJ",
  liability: "ODP",
  business: "PODN",
  travel: "CEST",
  accident: "URAZ",
  life: "ZIV",
};

export interface DemoAdvisor {
  name: string;
  isHouse: boolean;
}

export interface DemoClient {
  advisor: number;
  kind: "person" | "company";
  /** As the book shows it: `Petra Dvořáková`. */
  name: string;
  /** As statements print it: `Dvořáková Petra`. */
  statementName: string;
}

export interface DemoAgreement {
  code: InsurerCode;
  productLine: ProductLine;
  effectiveFrom: string;
  effectiveTo: string | null;
  firstYearRateBp: number;
  renewalRateBp: number;
  acquisitionBp: number | null;
  clawbackMethod: ClawbackMethod;
  clawbackWindowMonths: number | null;
  legalRuleCode: string | null;
}

export interface DemoPolicy {
  id: number;
  code: InsurerCode;
  client: number;
  productLine: ProductLine;
  /** As the brokerage records it. */
  number: string;
  /** Canonical key of `number` (no insurer rules: rules apply to statement numbers). */
  key: string;
  start: string;
  end: string | null;
  endReason: EndReason | null;
  termKind: TermKind;
  frequency: PaymentFrequency;
  premiumAnnualMinor: bigint;
  vehicles: number;
}

export type DemoSize = "demo" | "sandbox";

/**
 * How big a generated brokerage is (docs/04 §5). The shared demo is the whole
 * brokerage with a year of closed history (~120 MB). A personal sandbox keeps
 * every insurer, format and injected anomaly but about a fifth of the lines
 * and three closed months (~1,500 policies, ~8 MB), so 25 of them stay well
 * inside Neon Free's 1 GB next to the demo.
 */
export const DEMO_SIZES: Readonly<Record<DemoSize, { lineShare: number; historyMonths: number }>> = {
  demo: { lineShare: 1, historyMonths: 12 },
  sandbox: { lineShare: 0.22, historyMonths: 3 },
};

export interface DemoOptions {
  seed: number;
  size: DemoSize;
  /** The waiting month, `YYYY-MM`. */
  anchor: string;
  /** The CZ-ZDPZ-50 cap in force (legal_rules, ADR 0013): the job reads it, tests pass the seeded value. */
  zdpzCapMonths: number;
}

export interface DemoBook {
  options: DemoOptions;
  advisors: DemoAdvisor[];
  clients: DemoClient[];
  agreements: DemoAgreement[];
  policies: DemoPolicy[];
  /** The closed months before the anchor (12 for the demo, 3 for a sandbox), oldest first. */
  history: string[];
}

interface Terms {
  firstYearRateBp: number;
  renewalRateBp: number;
  acquisitionBp: number | null;
  clawbackMethod: ClawbackMethod;
  clawbackWindowMonths: number | null;
  /** Annual premium range in whole CZK. */
  premium: readonly [number, number];
}

const TERMS: Readonly<Record<ProductLine, Terms>> = {
  motor_liability: { firstYearRateBp: 1200, renewalRateBp: 800, acquisitionBp: null, clawbackMethod: "linear", clawbackWindowMonths: 12, premium: [3_000, 9_000] },
  motor_hull: { firstYearRateBp: 1500, renewalRateBp: 1000, acquisitionBp: null, clawbackMethod: "linear", clawbackWindowMonths: 12, premium: [8_000, 25_000] },
  household: { firstYearRateBp: 2000, renewalRateBp: 1500, acquisitionBp: null, clawbackMethod: "full_within", clawbackWindowMonths: 12, premium: [2_000, 8_000] },
  property: { firstYearRateBp: 1800, renewalRateBp: 1200, acquisitionBp: null, clawbackMethod: "full_within", clawbackWindowMonths: 12, premium: [5_000, 30_000] },
  liability: { firstYearRateBp: 1500, renewalRateBp: 1000, acquisitionBp: null, clawbackMethod: "linear", clawbackWindowMonths: 12, premium: [1_500, 6_000] },
  business: { firstYearRateBp: 1500, renewalRateBp: 1200, acquisitionBp: null, clawbackMethod: "linear", clawbackWindowMonths: 12, premium: [10_000, 60_000] },
  travel: { firstYearRateBp: 1000, renewalRateBp: 1000, acquisitionBp: null, clawbackMethod: "none", clawbackWindowMonths: null, premium: [1_500, 4_000] },
  accident: { firstYearRateBp: 2000, renewalRateBp: 1500, acquisitionBp: null, clawbackMethod: "full_within", clawbackWindowMonths: 12, premium: [2_000, 6_000] },
  life: { firstYearRateBp: 300, renewalRateBp: 300, acquisitionBp: 9000, clawbackMethod: "zdpz_50_pro_rata", clawbackWindowMonths: null, premium: [6_000, 36_000] },
};

/** docs/04 §3 product mix (life is Sedmikráska's alone; Skalní insures vehicles). */
const NON_LIFE_MIX: readonly (readonly [ProductLine, number])[] = [
  ["motor_liability", 32],
  ["motor_hull", 14],
  ["household", 16],
  ["property", 10],
  ["liability", 8],
  ["business", 5],
  ["travel", 5],
  ["accident", 2],
];

function productMix(code: InsurerCode): readonly (readonly [ProductLine, number])[] {
  if (code === "SED") {
    return [["life", 1]];
  }
  if (code === "SKA") {
    return [
      ["motor_liability", 70],
      ["motor_hull", 30],
    ];
  }
  return NON_LIFE_MIX;
}

/**
 * Monthly-heavy so that ≈ 7,000 policies give the manifest's ≈ 5,700 lines a
 * month (docs/04 §3 lists 45 % monthly; with that mix the same line count
 * needs ≈ 9,000 policies).
 */
const FREQUENCIES: readonly (readonly [PaymentFrequency, number])[] = [
  ["monthly", 70],
  ["quarterly", 12],
  ["semiannual", 6],
  ["annual", 12],
];

const LIFE_FREQUENCIES: readonly (readonly [PaymentFrequency, number])[] = [
  ["monthly", 85],
  ["quarterly", 8],
  ["annual", 6],
  ["single", 1],
];

/** Petra keeps the house accounts; the weights are the advisors' shares of the book. */
const ADVISORS: readonly (DemoAdvisor & { weight: number })[] = [
  { name: "Petra Dvořáková", isHouse: true, weight: 300 },
  { name: "Tomáš Krejčí", isHouse: false, weight: 1800 },
  { name: "Lenka Marková", isHouse: false, weight: 1700 },
  { name: "Ondřej Svoboda", isHouse: false, weight: 1700 },
  { name: "Jana Horáková", isHouse: false, weight: 1500 },
];

/** Skalní's fleets (docs/04 §3: fleet policies, one statement line per vehicle). */
const FLEETS = 25;
/** Books start this many months before the anchor (docs/04 §3: six years). */
const BOOK_MONTHS = 72;
const ENDED_SHARE = 0.06;
const AGREEMENTS_FROM = "2019-01-01";

const SYLLABLES = ["bra", "vo", "ka", "li", "mo", "ste", "ro", "va", "du", "ne", "pe", "zi", "ha", "to", "ko", "ra"] as const;
const COMPANY_ENDINGS = ["tek", "mont", "bor", "plast", "trans", "stav", "servis", "tech"] as const;

function pad(value: number, length: number): string {
  return String(value).padStart(length, "0");
}

/** `YYYY-MM` plus `months`. */
export function addMonths(month: string, months: number): string {
  const index = monthIndex(month) + months;
  return `${pad(Math.floor(index / 12), 4)}-${pad((index % 12) + 1, 2)}`;
}

function weighted<T>(random: Random, entries: readonly (readonly [T, number])[]): T {
  const total = entries.reduce((sum, [, weight]) => sum + weight, 0);
  let roll = random.next() * total;
  for (const [value, weight] of entries) {
    roll -= weight;
    if (roll < 0) {
      return value;
    }
  }
  const last = entries.at(-1);
  if (last === undefined) {
    throw new Error("weighted pick from an empty list");
  }
  return last[0];
}

function shuffle<T>(random: Random, items: T[]): T[] {
  for (let index = items.length - 1; index > 0; index -= 1) {
    const other = random.int(0, index);
    const item = items[index] as T;
    items[index] = items[other] as T;
    items[other] = item;
  }
  return items;
}

// ---------------------------------------------------------------- agreements

/** A small per-insurer spread so the eleven price lists differ. */
function spread(code: InsurerCode): number {
  return ((INSURER_CODES.indexOf(code) % 3) - 1) * 100;
}

function agreementsFor(anchor: string): DemoAgreement[] {
  const agreements: DemoAgreement[] = [];
  // Lipová cut its motor-liability rates from month −5 (docs/04 §3: exercises effective dating).
  const rateCut = `${addMonths(anchor, -5)}-01`;
  for (const code of INSURER_CODES) {
    for (const [productLine] of productMix(code)) {
      const terms = TERMS[productLine];
      const delta = productLine === "life" || productLine === "travel" ? 0 : spread(code);
      const base: DemoAgreement = {
        code,
        productLine,
        effectiveFrom: AGREEMENTS_FROM,
        effectiveTo: null,
        firstYearRateBp: terms.firstYearRateBp + delta,
        renewalRateBp: terms.renewalRateBp + delta,
        acquisitionBp: terms.acquisitionBp,
        clawbackMethod: terms.clawbackMethod,
        clawbackWindowMonths: terms.clawbackWindowMonths,
        legalRuleCode: terms.clawbackMethod === "zdpz_50_pro_rata" ? "CZ-ZDPZ-50" : null,
      };
      if (code === "LIP" && productLine === "motor_liability") {
        agreements.push({ ...base, effectiveTo: rateCut });
        agreements.push({ ...base, effectiveFrom: rateCut, firstYearRateBp: base.firstYearRateBp - 100, renewalRateBp: base.renewalRateBp - 100 });
      } else {
        agreements.push(base);
      }
    }
  }
  return agreements;
}

/** The agreement in force on `day` — the `LATERAL … ORDER BY effective_from DESC LIMIT 1` of the matching SQL. */
export function agreementOn(book: Pick<DemoBook, "agreements">, code: InsurerCode, productLine: ProductLine, day: string): DemoAgreement {
  let found: DemoAgreement | null = null;
  for (const agreement of book.agreements) {
    if (agreement.code !== code || agreement.productLine !== productLine || agreement.effectiveFrom > day) {
      continue;
    }
    if (agreement.effectiveTo !== null && agreement.effectiveTo <= day) {
      continue;
    }
    if (found === null || agreement.effectiveFrom > found.effectiveFrom) {
      found = agreement;
    }
  }
  if (found === null) {
    throw new Error(`no agreement for ${code} ${productLine} on ${day}`);
  }
  return found;
}

// ---------------------------------------------------------------- numbers

/** A number in `code`'s format, as the brokerage records it (unique per insurer by canonical key in the book). */
export function bookNumber(code: InsurerCode, random: Random, start: string): string {
  const year = start.slice(0, 4);
  switch (code) {
    case "LIP":
    case "SKA":
      return pad(random.int(1, 9_999_999), 7);
    case "VLT":
      return `VL/${year}/${pad(random.int(1, 999_999), 6)}`;
    case "ROS":
      return `R-77${pad(random.int(0, 999_999), 6)}`;
    case "HOR":
      return String(random.int(100_000, 9_999_999));
    case "BRZ":
      return `BZ-${year}-${pad(random.int(1, 9_999), 4)}`;
    case "JIS":
      return `J${pad(random.int(1, 999_999), 6)}`;
    case "MLY":
      return `${pad(random.int(100, 999), 3)}-${pad(random.int(0, 999), 3)}-${pad(random.int(0, 999), 3)}`;
    case "LED":
      return `${random.int(1_000_000, 9_999_999)}-${random.pick(["K", "L", "M", "X"])}`;
    case "SED":
      return `SL${pad(random.int(1, 99_999_999), 8)}`;
    case "PRI":
      return `P ${year} ${pad(random.int(1, 999_999), 6)}`;
  }
}

/**
 * The number as the insurer prints it (docs/04 §4): Horal pads to ten
 * digits (the canonical key drops the zeros), Skalní wraps it in `SK … 01`
 * (its two rules take it apart again), everyone else prints the book's.
 */
export function printedNumber(policy: Pick<DemoPolicy, "code" | "number" | "id">): string {
  if (policy.code === "HOR") {
    return policy.number.padStart(10, "0");
  }
  if (policy.code === "SKA") {
    return `SK ${policy.number} ${pad(1 + (policy.id % 99), 2)}`;
  }
  return policy.number;
}

// ---------------------------------------------------------------- policies

interface Draft {
  code: InsurerCode;
  productLine: ProductLine;
  number: string;
  key: string;
  start: string;
  end: string | null;
  endReason: EndReason | null;
  frequency: PaymentFrequency;
  premiumAnnualMinor: bigint;
  vehicles: number;
}

function day(random: Random, month: string): string {
  return `${month}-${pad(random.int(1, 28), 2)}`;
}

function endReason(random: Random, productLine: ProductLine): EndReason {
  if (productLine === "life") {
    return random.pick(["notice_client", "non_payment"] as const);
  }
  if (productLine === "motor_liability" || productLine === "motor_hull") {
    return random.pick(["notice_client", "vehicle_deregistered", "ownership_change"] as const);
  }
  return random.pick(["notice_client", "non_payment"] as const);
}

class NumberPool {
  private readonly keys = new Map<InsurerCode, Set<string>>();

  take(code: InsurerCode, random: Random, start: string): { number: string; key: string } {
    const used = this.keys.get(code) ?? new Set<string>();
    this.keys.set(code, used);
    for (;;) {
      const number = bookNumber(code, random, start);
      const key = policyKey(number, []);
      if (!used.has(key)) {
        used.add(key);
        return { number, key };
      }
    }
  }

  has(code: InsurerCode, key: string): boolean {
    return this.keys.get(code)?.has(key) ?? false;
  }
}

interface DraftShape {
  plain?: boolean;
  fleet?: boolean;
}

/**
 * One policy. `plain` policies are monthly, single-vehicle, in force and past
 * their first year — exactly one line a month, which is what the line-count
 * adjustment adds and removes.
 */
function draftPolicy(code: InsurerCode, random: Random, anchor: string, numbers: NumberPool, shape: DraftShape = {}): Draft {
  const productLine = shape.fleet === true ? "motor_liability" : weighted(random, productMix(code));
  const frequency: PaymentFrequency =
    shape.plain === true || shape.fleet === true
      ? "monthly"
      : productLine === "travel"
        ? "annual"
        : weighted(random, productLine === "life" ? LIFE_FREQUENCIES : FREQUENCIES);
  let startMonth = addMonths(anchor, -random.int(shape.plain === true ? 13 : 0, BOOK_MONTHS - 1));
  let end: string | null = null;
  let reason: EndReason | null = null;
  if (shape.plain !== true && shape.fleet !== true && random.chance(ENDED_SHARE)) {
    const endMonth = addMonths(anchor, -random.int(1, 12));
    // Half of the ended policies end inside their first year, where the agreements claw back.
    const earliest = addMonths(anchor, -(BOOK_MONTHS - 1));
    const firstYear = random.chance(0.5);
    startMonth = addMonths(endMonth, -random.int(1, firstYear ? 10 : 48));
    if (startMonth < earliest) {
      startMonth = earliest;
    }
    end = day(random, endMonth);
    reason = endReason(random, productLine);
  }
  const start = day(random, startMonth);
  const [low, high] = TERMS[productLine].premium;
  const vehicles = shape.fleet === true ? random.int(15, 40) : 1;
  const premiumCzk = shape.fleet === true ? vehicles * random.int(6_000, 15_000) : random.int(low, high);
  const { number, key } = numbers.take(code, random, start);
  return { code, productLine, number, key, start, end, endReason: reason, frequency, premiumAnnualMinor: BigInt(premiumCzk) * 100n, vehicles };
}

function isPlain(draft: Draft, anchor: string): boolean {
  return draft.frequency === "monthly" && draft.vehicles === 1 && draft.end === null && monthsBetween(draft.start, anchor) >= 13;
}

// ---------------------------------------------------------------- lines

function lineDay(policy: Pick<DemoPolicy, "id" | "code">, month: string, salt = 0): string {
  // Přístav prints the period (`11/2026`), which reads back as the 1st.
  if (policy.code === "PRI") {
    return `${month}-01`;
  }
  return `${month}-${pad(1 + ((policy.id * 7 + monthIndex(month) + salt) % 28), 2)}`;
}

function plate(policy: Pick<DemoPolicy, "id">, vehicle: number): string {
  const first = PLATE_LETTERS[policy.id % PLATE_LETTERS.length] ?? "A";
  const second = PLATE_LETTERS[(policy.id >> 4) % PLATE_LETTERS.length] ?? "B";
  return `${1 + (policy.id % 9)}${first}${second} ${pad((policy.id * 100 + vehicle) % 10_000, 4)}`;
}

/** The clawback the matching SQL expects for an ended policy (step 5), as a positive amount. */
export function clawbackDue(book: Pick<DemoBook, "agreements" | "options">, policy: DemoPolicy): bigint {
  if (policy.end === null) {
    return 0n;
  }
  const agreement = agreementOn(book, policy.code, policy.productLine, policy.start);
  const months = startedMonths(policy.start, policy.end);
  const paid =
    BigInt(firstYearInstalments(policy.start, policy.end, policy.frequency)) *
    commissionMinor(instalmentMinor(policy.premiumAnnualMinor, policy.frequency, 1), agreement.firstYearRateBp);
  switch (agreement.clawbackMethod) {
    case "none":
      return 0n;
    case "full_within":
      return months < (agreement.clawbackWindowMonths ?? 0) ? paid : 0n;
    case "linear":
      return linearClawbackMinor(paid, months, agreement.clawbackWindowMonths ?? 0);
    case "zdpz_50_pro_rata":
      if (policy.endReason === "insured_event" || policy.frequency === "single") {
        return 0n;
      }
      return zdpzClawbackMinor(commissionMinor(policy.premiumAnnualMinor, agreement.acquisitionBp ?? 0), months, book.options.zdpzCapMonths);
  }
}

function seedLine(book: DemoBook, policy: DemoPolicy, month: string, fields: Pick<SeedLine, "kind" | "amountMinor" | "premiumMinor"> & { vehicleRef?: string; salt?: number }): SeedLine {
  const client = book.clients[policy.client];
  return {
    policyNumber: printedNumber(policy),
    clientName: client?.statementName ?? "",
    product: PRODUCT_CODES[policy.productLine],
    kind: fields.kind,
    lineDate: lineDay(policy, month, fields.salt),
    premiumMinor: fields.premiumMinor,
    amountMinor: fields.amountMinor,
    ...(policy.code === "SED" ? { monthsInForce: Math.max(monthsBetween(policy.start, month), 0) } : {}),
    ...(fields.vehicleRef === undefined ? {} : { vehicleRef: fields.vehicleRef }),
  };
}

/**
 * The commission lines of `policy` in `month`: the acquisition of a life
 * policy in its first month, otherwise one line per instalment due (one per
 * vehicle on a fleet) at the first-year or renewal rate of the agreement in
 * force on the line's day.
 */
export function instalmentLines(book: DemoBook, policy: DemoPolicy, month: string): SeedLine[] {
  const firstMonth = monthIndex(policy.start) === monthIndex(month);
  const agreement = agreementOn(book, policy.code, policy.productLine, lineDay(policy, month));
  if (agreement.acquisitionBp !== null && firstMonth) {
    const amount = commissionMinor(policy.premiumAnnualMinor, agreement.acquisitionBp);
    return [seedLine(book, policy, month, { kind: "acquisition", amountMinor: Number(amount), premiumMinor: Number(policy.premiumAnnualMinor) })];
  }
  if (!instalmentDue(policy.start, policy.end, policy.frequency, `${month}-01`)) {
    return [];
  }
  const base = instalmentMinor(policy.premiumAnnualMinor, policy.frequency, policy.vehicles);
  const rate = monthsBetween(policy.start, month) < 12 ? agreement.firstYearRateBp : agreement.renewalRateBp;
  const amount = Number(commissionMinor(base, rate));
  if (policy.vehicles === 1) {
    return [seedLine(book, policy, month, { kind: "renewal", amountMinor: amount, premiumMinor: Number(base) })];
  }
  return Array.from({ length: policy.vehicles }, (_, vehicle) =>
    seedLine(book, policy, month, { kind: "renewal", amountMinor: amount, premiumMinor: Number(base), vehicleRef: plate(policy, vehicle) }),
  );
}

/** The clawback of a policy that ended last month, when its agreement claws anything back. */
export function clawbackLines(book: DemoBook, policy: DemoPolicy, month: string): SeedLine[] {
  if (policy.end === null || monthIndex(policy.end) + 1 !== monthIndex(month)) {
    return [];
  }
  const returned = clawbackDue(book, policy);
  if (returned <= 0n) {
    return [];
  }
  const base = instalmentMinor(policy.premiumAnnualMinor, policy.frequency, 1);
  return [seedLine(book, policy, month, { kind: "clawback", amountMinor: -Number(returned), premiumMinor: Number(base), salt: 11 })];
}

/** Every clean line of `policy` in `month`. */
export function policyLines(book: DemoBook, policy: DemoPolicy, month: string): SeedLine[] {
  return [...instalmentLines(book, policy, month), ...clawbackLines(book, policy, month)];
}

// ---------------------------------------------------------------- the book

function personName(random: Random): { name: string; statementName: string } {
  const [male, female] = random.pick(SURNAMES);
  const isMale = random.chance(0.5);
  const first = isMale ? random.pick(FIRST_NAMES_MALE) : random.pick(FIRST_NAMES_FEMALE);
  const last = isMale ? male : female;
  // Lists show people surname first, as Czech lists and the insurers' statements do (04 §2, M9 review m17).
  return { name: `${last} ${first}`, statementName: `${last} ${first}` };
}

/** Invented words (`Bravotek s.r.o.`): no real company names in demo data. */
function companyName(random: Random): string {
  const word = `${random.pick(SYLLABLES)}${random.pick(SYLLABLES)}${random.pick(COMPANY_ENDINGS)}`;
  return `${word.charAt(0).toUpperCase()}${word.slice(1)} ${random.pick(COMPANY_FORMS)}`;
}

function bookFor(code: InsurerCode, target: number, options: DemoOptions, random: Random, numbers: NumberPool): Draft[] {
  const { anchor } = options;
  const drafts: Draft[] = [];
  let expected = 0;
  if (code === "SKA") {
    // Fleets shrink with the book, or their vehicle lines alone would exceed a sandbox's target.
    const fleets = Math.round(FLEETS * DEMO_SIZES[options.size].lineShare);
    for (let fleet = 0; fleet < fleets; fleet += 1) {
      const draft = draftPolicy(code, random, anchor, numbers, { fleet: true });
      drafts.push(draft);
      expected += draft.vehicles;
    }
  }
  // ≈ 0.75 lines a month per non-fleet policy with the mix above (0.85 for life).
  const perPolicy = code === "SED" ? 0.85 : 0.75;
  const count = Math.max(0, Math.round((target - expected) / perPolicy));
  for (let index = 0; index < count; index += 1) {
    drafts.push(draftPolicy(code, random, anchor, numbers));
  }
  return drafts;
}

function toPolicy(draft: Draft, id: number, client: number): DemoPolicy {
  return { id, client, termKind: draft.productLine === "travel" ? "fixed_auto_renew" : "indefinite", ...draft };
}

/**
 * Builds the book so that each insurer's clean statement for the anchor month
 * has exactly `cleanTargets[code]` lines: it drafts close to the target, then
 * adds or removes plain policies (one line a month each) until it is exact.
 */
export function buildBook(options: DemoOptions, cleanTargets: Readonly<Record<InsurerCode, number>>): DemoBook {
  const random = createRandom(seedFor(options.seed, "book"));
  const numbers = new NumberPool();
  const agreements = agreementsFor(options.anchor);
  const scratch: DemoBook = { options, advisors: [], clients: [], agreements, policies: [], history: [] };
  const drafts: Draft[] = [];
  for (const { code } of INSURERS) {
    const own = bookFor(code, cleanTargets[code], options, random, numbers);
    const adjust = createRandom(seedFor(options.seed, `adjust:${code}`));
    const count = () => own.reduce((sum, draft, index) => sum + policyLines(scratch, toPolicy(draft, index, 0), options.anchor).length, 0);
    let lines = count();
    while (lines < cleanTargets[code]) {
      own.push(draftPolicy(code, adjust, options.anchor, numbers, { plain: true }));
      lines += 1;
    }
    for (let index = own.length - 1; lines > cleanTargets[code] && index >= 0; index -= 1) {
      const draft = own[index];
      if (draft !== undefined && isPlain(draft, options.anchor)) {
        own.splice(index, 1);
        lines -= 1;
      }
    }
    if (lines !== cleanTargets[code]) {
      throw new Error(`book for ${code}: ${lines} lines, wanted ${cleanTargets[code]}`);
    }
    drafts.push(...own);
  }

  // Clients own one to five policies, across insurers; fleets belong to companies.
  const order = shuffle(random, drafts.map((_, index) => index));
  const clientOf = new Array<number>(drafts.length).fill(0);
  const clients: DemoClient[] = [];
  let remaining = 0;
  for (const index of order) {
    const draft = drafts[index] as Draft;
    if (remaining === 0 || draft.vehicles > 1) {
      const company = draft.vehicles > 1 || draft.productLine === "business" || random.chance(0.12);
      const advisor = ADVISORS.indexOf(weighted(random, ADVISORS.map((item) => [item, item.weight] as const)));
      if (company) {
        const name = companyName(random);
        clients.push({ advisor, kind: "company", name, statementName: name });
      } else {
        clients.push({ advisor, kind: "person", ...personName(random) });
      }
      remaining = draft.vehicles > 1 ? 1 : weighted(random, [[1, 25], [2, 25], [3, 20], [4, 15], [5, 15]] as const);
    }
    clientOf[index] = clients.length - 1;
    remaining -= 1;
  }

  const policies = drafts.map((draft, index) => toPolicy(draft, index, clientOf[index] ?? 0));
  const { historyMonths } = DEMO_SIZES[options.size];
  const history = Array.from({ length: historyMonths }, (_, index) => addMonths(options.anchor, index - historyMonths));
  return { options, advisors: ADVISORS.map(({ name, isHouse }) => ({ name, isHouse })), clients, agreements, policies, history };
}

/** Policies of `code` by id. */
export function policiesOf(book: DemoBook, code: InsurerCode): DemoPolicy[] {
  return book.policies.filter((policy) => policy.code === code);
}

/** The insurance period around `day` (anniversaries of the start) — for `current_period_*` and notice dates. */
export function insurancePeriod(start: string, day: string): { start: string; end: string } {
  const startYear = Number(start.slice(0, 4));
  const rest = start.slice(4);
  let year = Math.max(startYear, Number(day.slice(0, 4)) - 1);
  while (`${pad(year + 1, 4)}${rest}` <= day) {
    year += 1;
  }
  while (year > startYear && `${pad(year, 4)}${rest}` > day) {
    year -= 1;
  }
  const periodStart = `${pad(year, 4)}${rest}`;
  const next = new Date(`${pad(year + 1, 4)}${rest}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() - 1);
  return { start: periodStart, end: next.toISOString().slice(0, 10) };
}
