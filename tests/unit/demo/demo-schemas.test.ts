import { describe, expect, it } from "vitest";

import { demoSignInProblem, seedStageOf } from "@/features/demo/schemas";
import { DEMO_ACCOUNTS, isDemoEmail } from "@/shared/demo-accounts";

describe("seedStageOf", () => {
  it("names the book, the history months, the waiting statements and the close of the shared demo", () => {
    expect(seedStageOf(1, 15)).toBe("book");
    expect(seedStageOf(2, 15)).toBe("history");
    expect(seedStageOf(13, 15)).toBe("history");
    expect(seedStageOf(14, 15)).toBe("statements");
    expect(seedStageOf(15, 15)).toBe("close");
  });

  it("follows a sandbox's shorter history", () => {
    expect(seedStageOf(4, 6)).toBe("history");
    expect(seedStageOf(5, 6)).toBe("statements");
    expect(seedStageOf(6, 6)).toBe("close");
  });

  it("treats a step not yet recorded as the first", () => {
    expect(seedStageOf(0, 6)).toBe("book");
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
