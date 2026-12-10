import { labelKey, type MappedField } from "@/features/imports/schemas";

import type { MappingModel, ModelReply, ModelRequest } from "./model";
import { SAMPLE_CLOSE, SAMPLE_OPEN } from "./prompt";

/**
 * A deterministic stand-in for Claude (`AI_PROVIDER=fake`, never production):
 * maps headers by a few keywords so development and e2e exercise the whole
 * path — route, budget, usage, mapper states — without a key or spend.
 * A header containing `refuse` answers like a refusal.
 */
const KEYWORDS: readonly [RegExp, MappedField][] = [
  [/cislo smlouvy|c\. ?smlouvy|pojistk|smlouva/, "policyNumber"],
  [/provize|castka|amount/, "amount"],
  [/pojistnik|klient|jmeno/, "clientName"],
  [/obdobi|period/, "period"],
  [/datum|date/, "lineDate"],
  [/druh|typ/, "kind"],
  [/storno/, "clawbackFlag"],
  [/produkt|tarif/, "product"],
];

const ZERO_USAGE = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };

export function fakeModel(name: string): MappingModel {
  return {
    name,
    complete(request: ModelRequest): Promise<ModelReply> {
      const start = request.user.indexOf(SAMPLE_OPEN);
      const end = request.user.indexOf(SAMPLE_CLOSE);
      const sample = JSON.parse(request.user.slice(start + SAMPLE_OPEN.length, end)) as { headers: string[] };
      const keys = sample.headers.map(labelKey);
      if (keys.some((key) => key.includes("refuse"))) {
        return Promise.resolve({ stopReason: "refusal", text: null, usage: { ...ZERO_USAGE, inputTokens: 900 }, model: name });
      }
      const used = new Set<MappedField>();
      const columns = keys.flatMap((key, index) => {
        const field = KEYWORDS.find(([pattern, candidate]) => pattern.test(key) && !used.has(candidate))?.[1];
        if (field === undefined) {
          return [];
        }
        used.add(field);
        return [{ index, field, confidence: field === "kind" ? "low" : "high" }];
      });
      const text = JSON.stringify({ columns, decimal: ",", dates: "d.m.yyyy", kindSource: used.has("kind") ? "column" : "sign" });
      return Promise.resolve({ stopReason: "end_turn", text, usage: { ...ZERO_USAGE, inputTokens: 900, outputTokens: 120 }, model: name });
    },
  };
}
