import { labelKey, type MappedField } from "@/features/imports/schemas";

/**
 * Header words Czech insurers (and the odd English export) use for each
 * field, in `labelKey` form. The first entries are the most specific; a whole
 * phrase beats a phrase inside a longer label.
 */
export const SYNONYMS: Readonly<Record<MappedField, readonly string[]>> = {
  policyNumber: ["cislo smlouvy", "c. smlouvy", "cislo pojistne smlouvy", "smlouva / cislo", "policy number", "policy no", "pojistna smlouva", "smlouva"],
  clientName: ["pojistnik", "klient", "jmeno klienta", "smlouva / pojistnik", "policyholder", "client", "client name"],
  product: ["produkt", "druh pojisteni", "product", "produktova rada"],
  vehicleRef: ["spz", "rz", "registracni znacka", "vin", "vehicle"],
  lineDate: ["datum", "datum platby", "datum zauctovani", "date", "payment date", "obdobi / od"],
  period: ["obdobi", "period", "mesic"],
  premiumBase: ["pojistne", "premium", "zaklad provize", "predepsane pojistne"],
  amount: ["castka", "provize", "castka provize", "vyse provize", "commission", "amount"],
  kind: ["typ", "druh", "typ provize", "druh provize", "type", "kind"],
  clawbackFlag: ["storno", "storno (a/n)", "storno a/n", "clawback"],
  monthsInForce: ["mesicu trvani", "pocet mesicu", "months in force"],
};

function tokens(text: string): string[] {
  return text.split(/[^a-z0-9]+/).filter((token) => token !== "");
}

/** 3 = the whole label, 2 = every word of the synonym appears in the label, 0 = no match. */
function score(label: string, synonym: string): number {
  if (label === synonym) {
    return 3;
  }
  const words = tokens(label);
  return tokens(synonym).every((word) => words.includes(word)) ? 2 : 0;
}

/**
 * Suggests a column for each field from the header labels (04-screens §4.1):
 * the best-scoring pairs first, each label used once. The user confirms the
 * suggestion in the mapper; nothing is imported on a guess.
 */
export function suggestColumns(labels: readonly string[]): Partial<Record<MappedField, string>> {
  const candidates: { field: MappedField; label: string; score: number; rank: number }[] = [];
  for (const label of labels) {
    const key = labelKey(label);
    if (key === "") {
      continue;
    }
    for (const [field, synonyms] of Object.entries(SYNONYMS) as [MappedField, readonly string[]][]) {
      synonyms.forEach((synonym, rank) => {
        const value = score(key, synonym);
        if (value > 0) {
          candidates.push({ field, label, score: value, rank });
        }
      });
    }
  }
  candidates.sort((a, b) => b.score - a.score || a.rank - b.rank);
  const result: Partial<Record<MappedField, string>> = {};
  const used = new Set<string>();
  for (const candidate of candidates) {
    if (result[candidate.field] === undefined && !used.has(candidate.label)) {
      result[candidate.field] = candidate.label;
      used.add(candidate.label);
    }
  }
  return result;
}

/** How many distinct fields a row of labels names; used to find the header row. */
export function headerScore(labels: readonly string[]): number {
  return Object.keys(suggestColumns(labels)).length;
}
