/**
 * pg_trgm's `similarity()` in TypeScript, so the demo generator can check
 * that a name-similarity suggestion has exactly one clear winner before it
 * writes the line (matching step 6). Words are runs of letters and digits,
 * lower-cased, padded with two spaces in front and one behind; similarity is
 * shared trigrams over all distinct trigrams.
 *
 * Which characters count as letters depends on the database locale: a
 * Unicode-aware locale keeps `ř` inside a word, the C locale splits on it.
 * The generator accepts a name only when both readings agree.
 */
export type WordMode = "unicode" | "ascii";

const WORDS: Readonly<Record<WordMode, RegExp>> = {
  unicode: /[\p{L}\p{N}]+/gu,
  ascii: /[a-z0-9]+/g,
};

export function trigrams(text: string, mode: WordMode): Set<string> {
  const result = new Set<string>();
  for (const word of text.toLowerCase().match(WORDS[mode]) ?? []) {
    const chars = Array.from(`  ${word} `);
    for (let index = 0; index + 3 <= chars.length; index += 1) {
      result.add(chars.slice(index, index + 3).join(""));
    }
  }
  return result;
}

export function similarity(a: string, b: string, mode: WordMode): number {
  const left = trigrams(a, mode);
  const right = trigrams(b, mode);
  if (left.size === 0 || right.size === 0) {
    return 0;
  }
  let shared = 0;
  for (const trigram of left) {
    if (right.has(trigram)) {
      shared += 1;
    }
  }
  return shared / (left.size + right.size - shared);
}
