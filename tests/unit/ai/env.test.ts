import { describe, expect, it } from "vitest";

import { parseAiEnv } from "@/server/ai/env";

import { allowAll } from "../../support/bindings";

/** AI configuration (ADR 0012, T-AI-06): off by default, the fake never in production, Claude only via the gateway. */

const BASE = { APP_ENV: "preview", RL_AI: allowAll };
const GATEWAY = "https://gateway.ai.cloudflare.com/v1/account/kmen/anthropic";

describe("parseAiEnv", () => {
  it("is off by default and needs nothing else then", () => {
    expect(parseAiEnv({ ...BASE, AI_GATEWAY_BASE_URL: "TODO(user): later" })).toMatchObject({ AI_MAPPING_ENABLED: "false", AI_MODEL: "claude-haiku-5-5", AI_MONTHLY_BUDGET_USD: 10 });
  });

  it("requires the gateway, its token and the key once the real provider is on, naming only the settings", () => {
    expect(() => parseAiEnv({ ...BASE, AI_MAPPING_ENABLED: "true", AI_GATEWAY_BASE_URL: "https://api.anthropic.com", ANTHROPIC_API_KEY: "secret-value" })).toThrow(
      /AI_GATEWAY_BASE_URL, AI_GATEWAY_TOKEN$/,
    );
    expect(() => parseAiEnv({ ...BASE, AI_MAPPING_ENABLED: "true", AI_GATEWAY_BASE_URL: GATEWAY, ANTHROPIC_API_KEY: "secret-value" })).not.toThrow(/secret-value/);
    expect(parseAiEnv({ ...BASE, AI_MAPPING_ENABLED: "true", AI_GATEWAY_BASE_URL: GATEWAY, AI_GATEWAY_TOKEN: "t", ANTHROPIC_API_KEY: "k" }).AI_PROVIDER).toBe("anthropic");
  });

  it("allows the fake model outside production only", () => {
    expect(parseAiEnv({ ...BASE, APP_ENV: "local", AI_MAPPING_ENABLED: "true", AI_PROVIDER: "fake" }).AI_PROVIDER).toBe("fake");
    expect(() => parseAiEnv({ ...BASE, APP_ENV: "production", AI_MAPPING_ENABLED: "true", AI_PROVIDER: "fake" })).toThrow(/AI_PROVIDER/);
  });
});
