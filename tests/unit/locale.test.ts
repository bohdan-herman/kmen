import { describe, expect, it } from "vitest";

import { DEFAULT_LOCALE, isAppLocale, resolveLocale } from "@/i18n/locale";
import cs from "@/i18n/messages/cs.json";
import en from "@/i18n/messages/en.json";

describe("resolveLocale", () => {
  it("defaults to Czech", () => {
    expect(DEFAULT_LOCALE).toBe("cs");
    expect(resolveLocale(undefined)).toBe("cs");
  });

  it.each(["cs", "en"] as const)("accepts %s", (locale) => {
    expect(resolveLocale(locale)).toBe(locale);
    expect(isAppLocale(locale)).toBe(true);
  });

  it.each(["de", "EN", "", "cs-CZ", "__proto__"])("ignores %j", (value) => {
    expect(resolveLocale(value)).toBe("cs");
  });
});

function keyPaths(value: unknown, prefix = ""): string[] {
  if (typeof value !== "object" || value === null) {
    return [prefix];
  }
  return Object.entries(value).flatMap(([key, child]) => keyPaths(child, prefix === "" ? key : `${prefix}.${key}`));
}

describe("message catalogs", () => {
  it("have the same keys in Czech and English", () => {
    expect(keyPaths(en).toSorted()).toEqual(keyPaths(cs).toSorted());
  });

  it("have no empty strings", () => {
    const empty = (catalog: unknown) => keyPaths(catalog).filter((path) => path.split(".").reduce<unknown>((node, key) => (node as Record<string, unknown>)[key], catalog) === "");
    expect([...empty(cs), ...empty(en)]).toEqual([]);
  });
});
