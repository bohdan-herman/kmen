import { describe, expect, it } from "vitest";

import { counted, fill, taggedSegments } from "@/shared/i18n/copy";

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

describe("taggedSegments", () => {
  it("splits rich tags into segments and keeps plain text around them", () => {
    expect(taggedSegments("Petra vás zve do organizace <orgName>Javor s.r.o.</orgName> jako poradce <advisorName>Tomáš</advisorName>.")).toEqual([
      { tag: null, text: "Petra vás zve do organizace " },
      { tag: "orgName", text: "Javor s.r.o." },
      { tag: null, text: " jako poradce " },
      { tag: "advisorName", text: "Tomáš" },
      { tag: null, text: "." },
    ]);
  });

  it("leaves unclosed or mismatched tags as text", () => {
    expect(taggedSegments("a <orgName>b</advisorName> c")).toEqual([{ tag: null, text: "a <orgName>b</advisorName> c" }]);
    expect(taggedSegments("")).toEqual([]);
  });
});
