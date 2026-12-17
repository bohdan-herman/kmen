import { describe, expect, it } from "vitest";

import { forNodePostgres } from "../support/db";

describe("forNodePostgres", () => {
  it.each(["require", "prefer", "verify-ca"])("asks node-postgres for verify-full instead of %s", (mode) => {
    const url = forNodePostgres(`postgresql://owner:pw@ep-x.eu-central-1.aws.neon.tech/neondb?sslmode=${mode}&sslaccept=strict`);
    expect(new URL(url).searchParams.get("sslmode")).toBe("verify-full");
    expect(new URL(url).searchParams.has("sslaccept")).toBe(false);
  });

  it("leaves a local URL without TLS settings alone", () => {
    expect(forNodePostgres("postgres://postgres:pw@localhost:57432/kmen")).toBe("postgres://postgres:pw@localhost:57432/kmen");
  });
});
