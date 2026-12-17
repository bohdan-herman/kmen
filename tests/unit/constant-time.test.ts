import { describe, expect, it } from "vitest";

import { secretsEqual } from "@/server/security/constant-time";

describe("secretsEqual", () => {
  it("accepts identical secrets", async () => {
    expect(await secretsEqual("s3cret-value", "s3cret-value")).toBe(true);
  });

  it.each([
    ["a different value of the same length", "s3cret-valuf"],
    ["a prefix", "s3cret"],
    ["a longer value", "s3cret-value-and-more"],
    ["an empty value", ""],
  ])("rejects %s", async (_label, presented) => {
    expect(await secretsEqual(presented, "s3cret-value")).toBe(false);
  });
});
