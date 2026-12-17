import { describe, expect, it } from "vitest";

import { parseServerEnv } from "@/server/env";

const rateLimit = { limit: () => Promise.resolve({ success: true }) };
const noop = (): null => null;

const valid = {
  APP_ENV: "preview",
  APP_URL: "https://kmen-preview.example.workers.dev",
  HYPERDRIVE: { connectionString: "postgresql://kmen_app:secret-value@db.internal:5432/kmen" },
  BETTER_AUTH_SECRET: "s".repeat(48),
  TURNSTILE_SITE_KEY: "1x00000000000000000000BB",
  TURNSTILE_SECRET_KEY: "1x0000000000000000000000000000000AA",
  RL_AUTH: rateLimit,
  RL_INGEST: rateLimit,
  STATEMENTS: { put: noop, get: noop, head: noop, delete: noop, list: noop },
  JOBS: { send: noop, sendBatch: noop },
};

describe("parseServerEnv", () => {
  it("accepts a complete configuration", () => {
    expect(parseServerEnv(valid)).toEqual(valid);
  });

  it("reads the connection string from a binding object with a getter", () => {
    const binding = {
      get connectionString() {
        return valid.HYPERDRIVE.connectionString;
      },
    };
    expect(parseServerEnv({ ...valid, HYPERDRIVE: binding }).HYPERDRIVE.connectionString).toBe(
      valid.HYPERDRIVE.connectionString,
    );
  });

  it("allows plain http only for local development", () => {
    expect(parseServerEnv({ ...valid, APP_ENV: "local", APP_URL: "http://localhost:3000" }).APP_URL).toBe(
      "http://localhost:3000",
    );
    expect(() => parseServerEnv({ ...valid, APP_URL: "http://kmen.example.dev" })).toThrow(/APP_URL/);
  });

  it("accepts an optional deep health-check token of at least 32 characters", () => {
    const token = "a".repeat(64);
    expect(parseServerEnv({ ...valid, HEALTH_CHECK_TOKEN: token }).HEALTH_CHECK_TOKEN).toBe(token);
    expect(() => parseServerEnv({ ...valid, HEALTH_CHECK_TOKEN: "short" })).toThrow(/^Invalid server configuration: HEALTH_CHECK_TOKEN$/);
  });

  it("accepts an optional demo password of at least 12 characters", () => {
    expect(parseServerEnv({ ...valid, DEMO_ACCOUNT_PASSWORD: "demo-password-123" }).DEMO_ACCOUNT_PASSWORD).toBe("demo-password-123");
    expect(() => parseServerEnv({ ...valid, DEMO_ACCOUNT_PASSWORD: "short" })).toThrow(/^Invalid server configuration: DEMO_ACCOUNT_PASSWORD$/);
  });

  it.each([
    ["an unknown environment", { ...valid, APP_ENV: "staging" }, "APP_ENV"],
    ["a non-http URL", { ...valid, APP_URL: "javascript:alert(1)" }, "APP_URL"],
    ["a missing Hyperdrive binding", { ...valid, HYPERDRIVE: undefined }, "HYPERDRIVE"],
    ["a non-Postgres connection string", { ...valid, HYPERDRIVE: { connectionString: "mysql://x" } }, "HYPERDRIVE.connectionString"],
    ["a short session secret", { ...valid, BETTER_AUTH_SECRET: "short" }, "BETTER_AUTH_SECRET"],
    ["a missing Turnstile secret", { ...valid, TURNSTILE_SECRET_KEY: undefined }, "TURNSTILE_SECRET_KEY"],
    ["a missing rate-limit binding", { ...valid, RL_AUTH: {} }, "RL_AUTH"],
    ["a missing ingest rate-limit binding", { ...valid, RL_INGEST: undefined }, "RL_INGEST"],
    ["a statements binding that is not a bucket", { ...valid, STATEMENTS: { get: noop } }, "STATEMENTS"],
    ["a jobs binding that is not a queue", { ...valid, JOBS: {} }, "JOBS"],
  ])("rejects %s and names the setting", (_label, raw, name) => {
    expect(() => parseServerEnv(raw)).toThrow(name);
  });

  it("never echoes values in the error", () => {
    const raw = { ...valid, APP_ENV: "nope", HYPERDRIVE: { connectionString: "mysql://user:secret-value@h/db" } };
    expect(() => parseServerEnv(raw)).toThrow(/^Invalid server configuration: APP_ENV, HYPERDRIVE\.connectionString$/);
  });
});
