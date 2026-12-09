import { type NormalizationOp, type NormalizationRule, policyKey } from "@/shared/policy-key";

/**
 * Rule suggestions for unknown policy numbers (ADR 0009, US-23). For the
 * lines of one import whose key is not in the book, try single operations
 * of the closed DSL — and the pair of the two best — appended to the
 * insurer's current rules; an operation that turns at least
 * MIN_SUGGESTION_LINES of them into keys of the book becomes a suggestion
 * ("strip prefix LP- → 140 lines would match"). Pure: the matching job
 * feeds it rows and writes the result.
 *
 * Candidates come from the numbers themselves, never from user input:
 * - strip_prefix: the letters and separators before the first digit;
 * - strip_suffix: what follows the last digit;
 * - take_before / take_after: the separators that occur.
 * `remove_chars`, `ltrim_zeros` and `uppercase` change nothing the
 * canonical key does not already do on its own, so they are not tried.
 */

export const MIN_SUGGESTION_LINES = 10;
const MAX_SUGGESTIONS = 3;
const MAX_ARG = 16;
const SEPARATORS = [" ", "-", "/", ".", "_"] as const;

/** Preference among operations that fix the same number of lines (the plainest first). */
const OP_ORDER: readonly NormalizationOp[] = ["strip_prefix", "strip_suffix", "take_after", "take_before", "remove_chars", "ltrim_zeros", "uppercase"];

export interface UnknownLine {
  lineId: string;
  policyNumberRaw: string;
}

export interface SuggestedLine {
  lineId: string;
  /** The key the line gets with the suggested rules — a policy of the book. */
  policyKey: string;
}

export interface RuleSuggestion {
  /** One operation, or two applied in this order. */
  rules: NormalizationRule[];
  lines: SuggestedLine[];
}

function ruleId(rule: NormalizationRule): string {
  return `${rule.op}:${rule.arg ?? ""}`;
}

function candidatesOf(raw: string): NormalizationRule[] {
  const value = raw.trim();
  const found: NormalizationRule[] = [];
  const firstDigit = value.search(/\d/);
  if (firstDigit > 0) {
    for (let length = 1; length <= Math.min(firstDigit, MAX_ARG); length += 1) {
      found.push({ op: "strip_prefix", arg: value.slice(0, length) });
    }
  }
  const lastDigit = value.length - 1 - Array.from(value).reverse().findIndex((char) => /\d/.test(char));
  if (firstDigit !== -1 && lastDigit < value.length - 1) {
    const tail = value.slice(lastDigit + 1);
    for (let length = 1; length <= Math.min(tail.length, MAX_ARG); length += 1) {
      found.push({ op: "strip_suffix", arg: tail.slice(tail.length - length) });
    }
  }
  for (const separator of SEPARATORS) {
    if (value.includes(separator)) {
      found.push({ op: "take_before", arg: separator }, { op: "take_after", arg: separator });
    }
  }
  return found;
}

interface Scored {
  rules: NormalizationRule[];
  lines: SuggestedLine[];
}

function score(lines: readonly UnknownLine[], current: readonly NormalizationRule[], extra: readonly NormalizationRule[], bookKeys: ReadonlySet<string>): Scored {
  const rules = [...current, ...extra];
  const matched: SuggestedLine[] = [];
  for (const line of lines) {
    const key = policyKey(line.policyNumberRaw, rules);
    if (key !== "" && bookKeys.has(key)) {
      matched.push({ lineId: line.lineId, policyKey: key });
    }
  }
  return { rules: [...extra], lines: matched };
}

/** More lines first; then the plainer operation; then the longer (more specific) literal; then the literal itself. */
function better(a: Scored, b: Scored): number {
  if (a.lines.length !== b.lines.length) {
    return b.lines.length - a.lines.length;
  }
  if (a.rules.length !== b.rules.length) {
    return a.rules.length - b.rules.length;
  }
  for (let index = 0; index < a.rules.length; index += 1) {
    const left = a.rules[index];
    const right = b.rules[index];
    if (left === undefined || right === undefined) {
      break;
    }
    const byOp = OP_ORDER.indexOf(left.op) - OP_ORDER.indexOf(right.op);
    if (byOp !== 0) {
      return byOp;
    }
    const byLength = (right.arg ?? "").length - (left.arg ?? "").length;
    if (byLength !== 0) {
      return byLength;
    }
    const byArg = (left.arg ?? "").localeCompare(right.arg ?? "");
    if (byArg !== 0) {
      return byArg;
    }
  }
  return 0;
}

function bestFor(lines: readonly UnknownLine[], current: readonly NormalizationRule[], bookKeys: ReadonlySet<string>): Scored | null {
  const counts = new Map<string, { rule: NormalizationRule; count: number }>();
  for (const line of lines) {
    const seen = new Set<string>();
    for (const rule of candidatesOf(line.policyNumberRaw)) {
      const id = ruleId(rule);
      if (seen.has(id)) {
        continue;
      }
      seen.add(id);
      const entry = counts.get(id) ?? { rule, count: 0 };
      entry.count += 1;
      counts.set(id, entry);
    }
  }
  const singles = [...counts.values()]
    .filter((entry) => entry.count >= MIN_SUGGESTION_LINES)
    .map((entry) => score(lines, current, [entry.rule], bookKeys))
    .filter((scored) => scored.lines.length > 0)
    .sort(better);
  const [first, second] = singles;
  if (first === undefined) {
    return null;
  }
  const options = [first];
  if (second !== undefined) {
    const [a] = first.rules;
    const [b] = second.rules;
    if (a !== undefined && b !== undefined) {
      options.push(score(lines, current, [a, b], bookKeys), score(lines, current, [b, a], bookKeys));
    }
  }
  // A pair must fix strictly more lines than the best single operation to be worth a second rule.
  const best = options.sort(better)[0] ?? first;
  return best.lines.length >= MIN_SUGGESTION_LINES ? best : null;
}

/**
 * Up to three suggestions for disjoint sets of lines, best first. `current`
 * are the insurer's active rules in order; suggested rules go after them.
 */
export function suggestRules(lines: readonly UnknownLine[], current: readonly NormalizationRule[], bookKeys: ReadonlySet<string>): RuleSuggestion[] {
  const suggestions: RuleSuggestion[] = [];
  let remaining = lines.filter((line) => !bookKeys.has(policyKey(line.policyNumberRaw, current)));
  while (suggestions.length < MAX_SUGGESTIONS) {
    const best = bestFor(remaining, current, bookKeys);
    if (best === null) {
      break;
    }
    suggestions.push({ rules: best.rules, lines: best.lines });
    const taken = new Set(best.lines.map((line) => line.lineId));
    remaining = remaining.filter((line) => !taken.has(line.lineId));
  }
  return suggestions;
}

/** The inbox group of the lines a suggestion would fix: one group per insurer and rule set. */
export function ruleGroupKey(insurerId: string, rules: readonly NormalizationRule[]): string {
  return `unknown_policy:rule:${insurerId}:${rules.map(ruleId).join("+")}`;
}

export const NOT_IN_BOOK_GROUP = "unknown_policy:not_in_book";
