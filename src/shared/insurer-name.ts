/**
 * An insurer's short name for tight places (04 §7 *PRI Přístav*, M9 review
 * M11 and m6): the registered name without its legal form after the comma
 * and without the generic word "pojišťovna". Falls back to the full name
 * when nothing would be left.
 */
const GENERIC_WORDS = /^(pojišťovna|pojišťovací|insurance|company)$/i;

export function shortInsurerName(name: string): string {
  const [registered = name] = name.split(",");
  const words = registered.trim().split(/\s+/);
  const kept = words.filter((word) => !GENERIC_WORDS.test(word));
  return kept.length === 0 ? registered.trim() : kept.join(" ");
}
