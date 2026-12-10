import { commissionMinor, instalmentMinor, instalmentsPerYear, monthsBetween, toleranceMinor } from "../../../shared/commission.ts";
import { todayInPrague } from "../../../shared/calendar-day.ts";
import { policyKey } from "../../../shared/policy-key.ts";
import type { SeedLine } from "./book.ts";
import {
  addMonths,
  agreementOn,
  bookNumber,
  buildBook,
  type DemoBook,
  DEMO_SIZES,
  type DemoOptions,
  type DemoPolicy,
  instalmentLines,
  policiesOf,
  policyLines,
  printedNumber,
} from "./brokerage.ts";
import { INSURER_CODES, INSURERS, type InsurerCode } from "./insurers.ts";
import { FIRST_NAMES_FEMALE, FIRST_NAMES_MALE, SURNAMES } from "./names.ts";
import { createRandom, type Random, seedFor } from "./random.ts";
import { RULES } from "./templates.ts";
import { similarity, type WordMode } from "./trigram.ts";

/**
 * The demo brokerage with its waiting month (docs/04 §3): the clean book of
 * brokerage.ts plus the anomalies injected into the anchor month's eleven
 * statements, and the manifest — the single source of truth for the demo's
 * numbers. Every count in the manifest is counted from what was injected,
 * and the unit tests hold it to the documented values.
 */

type Allocation = Readonly<Partial<Record<InsurerCode, number>>>;

/** Which insurer's statement carries which anomaly (docs/04 §3, "Injected anomalies"). */
export const ANOMALIES = {
  /** Lipová switched its export to `LP-` numbers: one `unknown_policy` group with a rule suggestion. */
  lipovaPrefix: { LIP: 140 },
  /** Policies not yet entered in the book: `unknown_policy` / not in book. */
  notInBook: { VLT: 4, ROS: 3, BRZ: 3, MLY: 2, LED: 3 },
  /** A mistyped number with a near-identical client name: `suggested_match`. */
  suggested: { HOR: 3, VLT: 3, ROS: 2, JIS: 2 },
  /** First-year policies paid at the renewal rate: `amount_mismatch`. */
  amountMismatch: { LIP: 8, VLT: 5, HOR: 6, ROS: 4, BRZ: 2 },
  /** Instalments due and not paid: `missing_payment`, CZK 41,200 in all. */
  missingPayments: { LIP: 10, VLT: 6, ROS: 5, HOR: 6, BRZ: 4, JIS: 2, MLY: 2, LED: 2 },
  /** Clawbacks on policies that are still active: `unexpected_clawback`. */
  unexpectedClawbacks: { LIP: 2, VLT: 2, HOR: 2, ROS: 1, BRZ: 1 },
  /** Přístav re-sent last month's lines: `duplicate_line`. */
  duplicates: { PRI: 12 },
} as const satisfies Record<string, Allocation>;

export type AnomalyKind = keyof typeof ANOMALIES;

/** CZK 41,200 in haléře. */
export const MISSING_PAYMENTS_MINOR = 4_120_000;

function allocated(allocation: Allocation, code: InsurerCode): number {
  return allocation[code] ?? 0;
}

function total(allocation: Allocation): number {
  return Object.values(allocation).reduce((sum, count) => sum + count, 0);
}

/** Lines an insurer's anchor statement gains (+) or loses (−) through the anomalies. */
function lineDelta(code: InsurerCode): number {
  return (
    allocated(ANOMALIES.notInBook, code) +
    allocated(ANOMALIES.unexpectedClawbacks, code) +
    allocated(ANOMALIES.duplicates, code) -
    allocated(ANOMALIES.missingPayments, code)
  );
}

export interface FuzzyLine {
  number: string;
  clientName: string;
}

export interface WaitingMonth {
  lipovaPrefix: ReadonlySet<number>;
  /** Policy id → the commission that should have been paid. */
  missing: ReadonlyMap<number, bigint>;
  amountMismatch: ReadonlySet<number>;
  /** Policy id → the (negative) clawback amount. */
  unexpectedClawbacks: ReadonlyMap<number, number>;
  suggested: ReadonlyMap<number, FuzzyLine>;
  notInBook: ReadonlyMap<InsurerCode, readonly SeedLine[]>;
  duplicates: readonly SeedLine[];
}

export interface DemoManifest {
  seed: number;
  anchor: string;
  book: { advisors: number; clients: number; policies: number; agreements: number; historyMonths: number; historyLines: number };
  waiting: {
    lines: number;
    linesByInsurer: Record<InsurerCode, number>;
    matched: number;
    /** One decimal, as the UI shows it: `96.9`. */
    matchedPercent: string;
    openExceptions: number;
    groups: number;
    byCause: Record<AnomalyKind, number>;
    missingPaymentsMinor: number;
  };
  /** After "make it a rule" (strip prefix `LP-`). */
  afterRule: { openExceptions: number; groups: number; matched: number; matchedPercent: string };
  /** After the missing payments go to the claim list (claim raised). */
  afterClaims: { openExceptions: number; groups: number };
  /** After two amount mismatches are resolved as claim raised. */
  afterTwoMismatches: { openExceptions: number; groups: number };
}

export interface Demo {
  book: DemoBook;
  waiting: WaitingMonth;
  manifest: DemoManifest;
}

// ---------------------------------------------------------------- selection

/** A policy whose anchor statement has exactly one ordinary instalment line and nothing else. */
function plainLine(book: DemoBook, policy: DemoPolicy): SeedLine | null {
  if (policy.vehicles !== 1 || policy.end !== null) {
    return null;
  }
  const lines = policyLines(book, policy, book.options.anchor);
  const [line] = lines;
  return lines.length === 1 && line !== undefined && line.kind === "renewal" ? line : null;
}

function candidates(book: DemoBook, code: InsurerCode, used: Set<number>, random: Random): DemoPolicy[] {
  const pool = policiesOf(book, code).filter((policy) => !used.has(policy.id) && plainLine(book, policy) !== null);
  return shuffle(random, pool);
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

function take(pool: readonly DemoPolicy[], count: number, accept: (policy: DemoPolicy) => boolean, what: string): DemoPolicy[] {
  const chosen: DemoPolicy[] = [];
  for (const policy of pool) {
    if (chosen.length === count) {
      break;
    }
    if (accept(policy)) {
      chosen.push(policy);
    }
  }
  if (chosen.length !== count) {
    throw new Error(`demo: only ${chosen.length} of ${count} policies for ${what}`);
  }
  return chosen;
}

/** The rate the matching SQL applies to `policy`'s instalment in the anchor month. */
function anchorRate(book: DemoBook, policy: DemoPolicy, day: string): { rate: number; firstYear: number; renewal: number } {
  const agreement = agreementOn(book, policy.code, policy.productLine, day);
  const firstYear = monthsBetween(policy.start, book.options.anchor) < 12;
  return { rate: firstYear ? agreement.firstYearRateBp : agreement.renewalRateBp, firstYear: agreement.firstYearRateBp, renewal: agreement.renewalRateBp };
}

/** 37 amounts around the mean that add up to exactly CZK 41,200. */
function missingAmounts(random: Random, count: number): bigint[] {
  const mean = Math.floor(MISSING_PAYMENTS_MINOR / count);
  const amounts: number[] = [];
  while (amounts.length + 2 <= count) {
    const spread = random.int(0, 400) * 100;
    amounts.push(mean + spread, mean - spread);
  }
  while (amounts.length < count) {
    amounts.push(mean);
  }
  const sum = amounts.reduce((acc, value) => acc + value, 0);
  amounts[amounts.length - 1] = (amounts.at(-1) ?? mean) + MISSING_PAYMENTS_MINOR - sum;
  return shuffle(random, amounts).map(BigInt);
}

/** The smallest instalment whose commission at `rateBp` rounds to `amount` (half away from zero). */
export function instalmentFor(amount: bigint, rateBp: number): bigint {
  const rate = BigInt(rateBp);
  const instalment = ((2n * amount - 1n) * 5_000n + rate - 1n) / rate;
  if (commissionMinor(instalment, rateBp) !== amount) {
    throw new Error(`no instalment gives ${amount} at ${rateBp} bp`);
  }
  return instalment;
}

function isAscii(name: string): boolean {
  return /^[A-Za-z .]+$/.test(name);
}

/** Drops one letter from the middle of the surname (`Svoboda Martin` → `Svobda Martin`). */
function typo(statementName: string): string {
  const [surname = "", ...rest] = statementName.split(" ");
  const at = Math.floor(surname.length / 2) + 1;
  return [`${surname.slice(0, at)}${surname.slice(at + 1)}`, ...rest].join(" ");
}

/** Changes the last digit until the number's key is in nobody's book. */
function mistype(code: InsurerCode, printed: string, keys: ReadonlySet<string>): string {
  const rules = RULES[code] ?? [];
  const last = printed.search(/\d(?=\D*$)/);
  for (let step = 1; step < 10; step += 1) {
    const digit = (Number(printed.charAt(last)) + step) % 10;
    const candidate = `${printed.slice(0, last)}${digit}${printed.slice(last + 1)}`;
    if (!keys.has(policyKey(candidate, rules))) {
      return candidate;
    }
  }
  throw new Error(`demo: cannot mistype ${code} number`);
}

interface Scored {
  policy: DemoPolicy;
  score: number;
}

/**
 * The candidates matching step 6 would score for a line of `code` with this
 * client name and premium: same insurer, instalment within 2 %, name
 * similarity at least pg_trgm's default threshold 0.3.
 */
function scoreCandidates(book: DemoBook, code: InsurerCode, name: string, premiumMinor: bigint, mode: WordMode): Scored[] {
  const scored: Scored[] = [];
  for (const policy of policiesOf(book, code)) {
    const instalment = instalmentMinor(policy.premiumAnnualMinor, policy.frequency, policy.vehicles);
    const delta = premiumMinor > instalment ? premiumMinor - instalment : instalment - premiumMinor;
    if (delta * 50n > instalment) {
      continue;
    }
    const score = similarity(book.clients[policy.client]?.name ?? "", name, mode);
    if (score >= 0.3) {
      scored.push({ policy, score });
    }
  }
  return scored.sort((a, b) => b.score - a.score);
}

const MODES: readonly WordMode[] = ["unicode", "ascii"];

/** A clear winner in either locale: ≥ 0.65 and ≥ 0.15 ahead (the SQL asks for 0.6 and 0.1). */
function clearWinner(book: DemoBook, policy: DemoPolicy, name: string, premiumMinor: bigint): boolean {
  return MODES.every((mode) => {
    const [best, runnerUp] = scoreCandidates(book, policy.code, name, premiumMinor, mode);
    return best !== undefined && best.policy.id === policy.id && best.score >= 0.65 && (runnerUp === undefined || best.score - runnerUp.score >= 0.15);
  });
}

/** Nobody in the book comes near (< 0.55) in either locale. */
function noCandidate(book: DemoBook, code: InsurerCode, name: string, premiumMinor: bigint): boolean {
  return MODES.every((mode) => (scoreCandidates(book, code, name, premiumMinor, mode)[0]?.score ?? 0) < 0.55);
}

function selectWaiting(book: DemoBook): WaitingMonth {
  const { anchor, seed } = book.options;
  const day = `${anchor}-01`;
  const random = createRandom(seedFor(seed, "waiting"));
  const used = new Set<number>();
  const keys = new Map<InsurerCode, Set<string>>(INSURER_CODES.map((code) => [code, new Set(policiesOf(book, code).map((policy) => policy.key))]));
  const mark = (policies: readonly DemoPolicy[]) => {
    for (const policy of policies) {
      used.add(policy.id);
    }
    return policies;
  };

  const lipovaPrefix = new Set(mark(take(candidates(book, "LIP", used, random), ANOMALIES.lipovaPrefix.LIP, () => true, "LP- numbers")).map((policy) => policy.id));

  // Missing payments: annual instalments first (one commission is then a believable CZK 600–1,600);
  // each premium is set so that the 37 expected commissions add up to exactly CZK 41,200.
  const amounts = missingAmounts(random, total(ANOMALIES.missingPayments));
  const missing = new Map<number, bigint>();
  const frequencyRank = { annual: 0, semiannual: 1, quarterly: 2, monthly: 3, single: 4 } as const;
  for (const code of INSURER_CODES) {
    const pool = candidates(book, code, used, random).sort((a, b) => frequencyRank[a.frequency] - frequencyRank[b.frequency]);
    for (const policy of mark(take(pool, allocated(ANOMALIES.missingPayments, code), (item) => item.productLine !== "life", `missing payments at ${code}`))) {
      const amount = amounts[missing.size] ?? 0n;
      const instalment = instalmentFor(amount, anchorRate(book, policy, day).rate);
      policy.premiumAnnualMinor = instalment * BigInt(instalmentsPerYear(policy.frequency));
      missing.set(policy.id, amount);
    }
  }

  const amountMismatch = new Set<number>();
  for (const code of INSURER_CODES) {
    const accept = (policy: DemoPolicy) => {
      const { firstYear, renewal } = anchorRate(book, policy, day);
      if (monthsBetween(policy.start, anchor) >= 12 || firstYear === renewal) {
        return false;
      }
      const base = instalmentMinor(policy.premiumAnnualMinor, policy.frequency, 1);
      const expected = commissionMinor(base, firstYear);
      // Clearly outside the tolerance (max(CZK 1, 1 %)), not just past it.
      return expected - commissionMinor(base, renewal) > toleranceMinor(expected) + 50n;
    };
    for (const policy of mark(take(candidates(book, code, used, random), allocated(ANOMALIES.amountMismatch, code), accept, `amount mismatches at ${code}`))) {
      amountMismatch.add(policy.id);
    }
  }

  const unexpectedClawbacks = new Map<number, number>();
  for (const code of INSURER_CODES) {
    for (const policy of mark(take(candidates(book, code, used, random), allocated(ANOMALIES.unexpectedClawbacks, code), () => true, `clawbacks at ${code}`))) {
      const { firstYear } = anchorRate(book, policy, day);
      const amount = commissionMinor(instalmentMinor(policy.premiumAnnualMinor, policy.frequency, 1) * 12n, firstYear);
      unexpectedClawbacks.set(policy.id, -Number(amount > 10_000n ? amount : 10_000n));
    }
  }

  const suggested = new Map<number, FuzzyLine>();
  for (const code of INSURER_CODES) {
    const accept = (policy: DemoPolicy) => {
      const client = book.clients[policy.client];
      const line = plainLine(book, policy);
      if (client === undefined || client.kind !== "person" || !isAscii(client.statementName) || line === null) {
        return false;
      }
      const name = typo(client.statementName);
      return clearWinner(book, policy, name, BigInt(line.premiumMinor));
    };
    for (const policy of mark(take(candidates(book, code, used, random), allocated(ANOMALIES.suggested, code), accept, `suggestions at ${code}`))) {
      const client = book.clients[policy.client];
      suggested.set(policy.id, { number: mistype(code, printedNumber(policy), keys.get(code) ?? new Set()), clientName: typo(client?.statementName ?? "") });
    }
  }

  const notInBook = new Map<InsurerCode, SeedLine[]>();
  for (const code of INSURER_CODES) {
    const lines: SeedLine[] = [];
    const codeKeys = keys.get(code) ?? new Set<string>();
    while (lines.length < allocated(ANOMALIES.notInBook, code)) {
      const start = `${addMonths(anchor, -random.int(0, 3))}-15`;
      const number = bookNumber(code, random, start);
      const key = policyKey(number, []);
      const [male, female] = random.pick(SURNAMES);
      const name = random.chance(0.5) ? `${male} ${random.pick(FIRST_NAMES_MALE)}` : `${female} ${random.pick(FIRST_NAMES_FEMALE)}`;
      const premiumMinor = random.int(300, 2_000) * 100;
      if (codeKeys.has(key) || !noCandidate(book, code, name, BigInt(premiumMinor))) {
        continue;
      }
      codeKeys.add(key);
      lines.push({
        policyNumber: printedNumber({ code, number, id: 1_000_000 + lines.length }),
        clientName: name,
        product: code === "SED" ? "ZIV" : "POV",
        kind: "renewal",
        lineDate: code === "PRI" ? `${anchor}-01` : `${anchor}-${String(10 + lines.length).padStart(2, "0")}`,
        premiumMinor,
        amountMinor: Number(commissionMinor(BigInt(premiumMinor), 1_000)),
      });
    }
    notInBook.set(code, lines);
  }

  // Přístav re-sends twelve of last month's lines verbatim.
  const previous = addMonths(anchor, -1);
  const sent = policiesOf(book, "PRI").flatMap((policy) => instalmentLines(book, policy, previous));
  const duplicates = shuffle(random, sent).slice(0, ANOMALIES.duplicates.PRI);
  if (duplicates.length !== ANOMALIES.duplicates.PRI) {
    throw new Error("demo: Přístav sent too few lines last month");
  }

  return { lipovaPrefix, missing, amountMismatch, unexpectedClawbacks, suggested, notInBook, duplicates };
}

// ---------------------------------------------------------------- statements

/** The anchor month's statement lines of `code`, with its anomalies. */
function waitingLines(book: DemoBook, waiting: WaitingMonth, code: InsurerCode): SeedLine[] {
  const { anchor } = book.options;
  const lines: SeedLine[] = [];
  for (const policy of policiesOf(book, code)) {
    if (waiting.missing.has(policy.id)) {
      continue;
    }
    for (const line of policyLines(book, policy, anchor)) {
      const fuzzy = waiting.suggested.get(policy.id);
      if (waiting.lipovaPrefix.has(policy.id)) {
        lines.push({ ...line, policyNumber: `LP-${line.policyNumber}` });
      } else if (fuzzy !== undefined) {
        lines.push({ ...line, policyNumber: fuzzy.number, clientName: fuzzy.clientName });
      } else if (waiting.amountMismatch.has(policy.id)) {
        const { renewal } = anchorRate(book, policy, `${anchor}-01`);
        lines.push({ ...line, amountMinor: Number(commissionMinor(BigInt(line.premiumMinor), renewal)) });
      } else {
        lines.push(line);
      }
    }
    const clawback = waiting.unexpectedClawbacks.get(policy.id);
    const [regular] = instalmentLines(book, policy, anchor);
    if (clawback !== undefined && regular !== undefined && code !== "PRI") {
      lines.push({ ...regular, kind: "clawback", amountMinor: clawback, lineDate: `${anchor}-27` });
    }
  }
  lines.push(...(waiting.notInBook.get(code) ?? []));
  if (code === "PRI") {
    lines.push(...waiting.duplicates);
  }
  return lines;
}

/** The statement lines of `code` for `month`: clean in history, with the anomalies in the anchor month. */
export function statementLinesFor(demo: Pick<Demo, "book" | "waiting">, code: InsurerCode, month: string): SeedLine[] {
  if (month === demo.book.options.anchor) {
    return waitingLines(demo.book, demo.waiting, code);
  }
  return policiesOf(demo.book, code).flatMap((policy) => policyLines(demo.book, policy, month));
}

// ---------------------------------------------------------------- manifest

function percent(part: number, whole: number): string {
  return whole === 0 ? "0.0" : ((part / whole) * 100).toFixed(1);
}

function manifestOf(demo: Omit<Demo, "manifest">): DemoManifest {
  const { book, waiting } = demo;
  const linesByInsurer = Object.fromEntries(INSURER_CODES.map((code) => [code, statementLinesFor(demo, code, book.options.anchor).length])) as Record<InsurerCode, number>;
  const lines = Object.values(linesByInsurer).reduce((sum, count) => sum + count, 0);
  const byCause = Object.fromEntries(Object.entries(ANOMALIES).map(([kind, allocation]) => [kind, total(allocation)])) as Record<AnomalyKind, number>;
  const notMatched = byCause.lipovaPrefix + byCause.notInBook + byCause.suggested + byCause.duplicates;
  const openExceptions = Object.values(byCause).reduce((sum, count) => sum + count, 0);
  const groups = Object.values(byCause).filter((count) => count > 0).length;
  const afterRule = openExceptions - byCause.lipovaPrefix;
  const afterClaims = afterRule - byCause.missingPayments;
  const historyLines = book.history.reduce((sum, month) => sum + INSURER_CODES.reduce((inner, code) => inner + statementLinesFor(demo, code, month).length, 0), 0);
  return {
    seed: book.options.seed,
    anchor: book.options.anchor,
    book: {
      advisors: book.advisors.length,
      clients: book.clients.length,
      policies: book.policies.length,
      agreements: book.agreements.length,
      historyMonths: book.history.length,
      historyLines,
    },
    waiting: {
      lines,
      linesByInsurer,
      matched: lines - notMatched,
      matchedPercent: percent(lines - notMatched, lines),
      openExceptions,
      groups,
      byCause,
      missingPaymentsMinor: Number([...waiting.missing.values()].reduce((sum, amount) => sum + amount, 0n)),
    },
    afterRule: { openExceptions: afterRule, groups: groups - 1, matched: lines - notMatched + byCause.lipovaPrefix, matchedPercent: percent(lines - notMatched + byCause.lipovaPrefix, lines) },
    afterClaims: { openExceptions: afterClaims, groups: groups - 2 },
    afterTwoMismatches: { openExceptions: afterClaims - 2, groups: groups - 2 },
  };
}

/** The whole demo for `options`: book, waiting-month anomalies and manifest. */
export function buildDemo(options: DemoOptions): Demo {
  const { lineShare } = DEMO_SIZES[options.size];
  const targets = Object.fromEntries(INSURERS.map((item) => [item.code, Math.round(item.lines * lineShare) - lineDelta(item.code)])) as Record<InsurerCode, number>;
  const book = buildBook(options, targets);
  const waiting = selectWaiting(book);
  return { book, waiting, manifest: manifestOf({ book, waiting }) };
}

/**
 * The waiting month for a demo created at `now`: last month in Prague, whose
 * statements arrive now. On 10 December the November statements are waiting
 * (docs/04 §3); the nightly reset on the 1st moves the demo on by a month.
 */
export function demoAnchor(now: Date): string {
  return addMonths(todayInPrague(now).slice(0, 7), -1);
}
