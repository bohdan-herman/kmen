import { describe, expect, it } from "vitest";

import { errorCode } from "@/shared/ui/page-message";

describe("errorCode", () => {
  it("turns the server digest into a support code", () => {
    expect(errorCode(Object.assign(new Error("hidden"), { digest: "1234567" }))).toBe("K-1234567");
  });

  it.each([
    ["an error without a digest", new Error("x")],
    ["a non-error value", { digest: "1234567" }],
    ["a non-string digest", Object.assign(new Error("x"), { digest: 42 })],
  ])("returns nothing for %s", (_label, error) => {
    expect(errorCode(error)).toBeUndefined();
  });
});
