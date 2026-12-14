import { describe, expect, it } from "vitest";

import { shortInsurerName } from "@/shared/insurer-name";

describe("shortInsurerName", () => {
  it("drops the legal form and the generic word", () => {
    expect(shortInsurerName("Lipová pojišťovna, a.s.")).toBe("Lipová");
    expect(shortInsurerName("Přístav pojišťovna, a.s.")).toBe("Přístav");
    expect(shortInsurerName("Rosnička pojišťovna, a.s.")).toBe("Rosnička");
  });

  it("keeps a name that has nothing to drop", () => {
    expect(shortInsurerName("Vltavín")).toBe("Vltavín");
    expect(shortInsurerName("Kooperace Morava")).toBe("Kooperace Morava");
  });

  it("falls back to the registered name when only generic words are left", () => {
    expect(shortInsurerName("Pojišťovna, a.s.")).toBe("Pojišťovna");
  });
});
