import { describe, expect, it } from "vitest";

import { counted, fill } from "@/shared/i18n/copy";

describe("fill", () => {
  it("fills placeholders and leaves unknown ones visible", () => {
    expect(fill("Zkuste to znovu za {seconds} s.", { seconds: 42 })).toBe("Zkuste to znovu za 42 s.");
    expect(fill("{a} a {b}", { a: "x" })).toBe("x a {b}");
  });
});

describe("counted", () => {
  const forms = ["0 znaků", "1 znak", "2 znaky"];

  it("picks the copy rendered for the count", () => {
    expect(counted(forms, 1)).toBe("1 znak");
    expect(counted(forms, 0)).toBe("0 znaků");
  });

  it("renders nothing for a count the server did not render", () => {
    expect(counted(forms, 7)).toBe("");
  });
});
