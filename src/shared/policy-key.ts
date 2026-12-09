/**
 * Policy-number normalisation (ADR 0009), shared by the browser preview, the
 * ingest endpoint and the matching job. Insurer rules are a closed DSL of
 * literal operations — never user-supplied regular expressions (T-IN-04) —
 * applied in order before the canonical key.
 */

export const NORMALIZATION_OPS = [
  "strip_prefix",
  "strip_suffix",
  "remove_chars",
  "take_before",
  "take_after",
  "ltrim_zeros",
  "uppercase",
] as const;

export type NormalizationOp = (typeof NORMALIZATION_OPS)[number];

export interface NormalizationRule {
  op: NormalizationOp;
  /** Literal argument: prefix, suffix, separator or character set (1–16 characters; none for the last two ops). */
  arg: string | null;
}

/** Ops that need a literal argument. */
export const OPS_WITH_ARG: ReadonlySet<NormalizationOp> = new Set(["strip_prefix", "strip_suffix", "remove_chars", "take_before", "take_after"]);

function applyRule(value: string, { op, arg }: NormalizationRule): string {
  const literal = arg ?? "";
  switch (op) {
    case "strip_prefix":
      return literal !== "" && value.startsWith(literal) ? value.slice(literal.length) : value;
    case "strip_suffix":
      return literal !== "" && value.endsWith(literal) ? value.slice(0, -literal.length) : value;
    case "remove_chars": {
      const remove = new Set(literal);
      return Array.from(value)
        .filter((char) => !remove.has(char))
        .join("");
    }
    case "take_before": {
      const at = literal === "" ? -1 : value.indexOf(literal);
      return at === -1 ? value : value.slice(0, at);
    }
    case "take_after": {
      const at = literal === "" ? -1 : value.indexOf(literal);
      return at === -1 ? value : value.slice(at + literal.length);
    }
    case "ltrim_zeros":
      return value.replace(/^0+/, "");
    case "uppercase":
      return value.toUpperCase();
  }
}

/**
 * The canonical key: upper case, only `A–Z0–9`, no leading zeros. Letters
 * with diacritics are dropped, not transliterated — policy numbers are ASCII.
 */
export function canonicalKey(value: string): string {
  return value
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .replace(/^0+/, "");
}

/** The insurer's rules in order, then the canonical key. */
export function policyKey(raw: string, rules: readonly NormalizationRule[]): string {
  return canonicalKey(rules.reduce(applyRule, raw.trim()));
}

/**
 * The rules that actually changed `raw`, in order — for explanations such as
 * "matched after rule *strip prefix LP-*" (US-20).
 */
export function rulesThatApply(raw: string, rules: readonly NormalizationRule[]): NormalizationRule[] {
  const applied: NormalizationRule[] = [];
  let value = raw.trim();
  for (const rule of rules) {
    const next = applyRule(value, rule);
    if (next !== value) {
      applied.push(rule);
    }
    value = next;
  }
  return applied;
}
