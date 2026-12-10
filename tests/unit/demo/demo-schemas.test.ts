import { describe, expect, it } from "vitest";

import { demoSignInProblem, SEED_STAGES, seedStageOf } from "@/features/demo/schemas";
import { DEMO_ACCOUNTS, isDemoEmail } from "@/shared/demo-accounts";

describe("seedStageOf", () => {
  it("names the book, the twelve history months, the waiting statements and the close", () => {
    expect(SEED_STAGES).toBe(15);
    expect(seedStageOf(1)).toBe("book");
    expect(seedStageOf(2)).toBe("history");
    expect(seedStageOf(13)).toBe("history");
    expect(seedStageOf(14)).toBe("statements");
    expect(seedStageOf(15)).toBe("close");
  });

  it("treats a step not yet recorded as the first", () => {
    expect(seedStageOf(0)).toBe("book");
  });
});

describe("demoSignInProblem", () => {
  it("accepts only the reasons the demo sign-in sends", () => {
    expect(demoSignInProblem("rate_limited")).toBe("rate_limited");
    expect(demoSignInProblem("unavailable")).toBe("unavailable");
    expect(demoSignInProblem("<script>")).toBeNull();
    expect(demoSignInProblem(["unavailable"])).toBeNull();
    expect(demoSignInProblem(undefined)).toBeNull();
  });
});

describe("isDemoEmail", () => {
  it("recognises the demo addresses however they are typed", () => {
    expect(isDemoEmail(DEMO_ACCOUNTS.manager.email)).toBe(true);
    expect(isDemoEmail(" Tomas@Example.com ")).toBe(true);
    expect(isDemoEmail("petra@javor.cz")).toBe(false);
    expect(isDemoEmail("petra@example.com.evil.test")).toBe(false);
  });
});
