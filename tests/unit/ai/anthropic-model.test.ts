import type * as AnthropicSdk from "@anthropic-ai/sdk";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { anthropicModel } from "@/server/ai/anthropic-model";
import type { AiEnv } from "@/server/ai/env";
import { ModelError } from "@/server/ai/model";

/**
 * The SDK adapter with a mocked SDK (roadmap M8.2): request shape, the
 * stop reason passed through, typed errors classified. No network, no key.
 */

const sdk = vi.hoisted(() => ({ create: vi.fn(), options: [] as unknown[] }));

vi.mock("@anthropic-ai/sdk", async (importOriginal) => {
  const actual = await importOriginal<typeof AnthropicSdk>();
  class FakeAnthropic {
    static APIError = actual.APIError;
    static APIConnectionError = actual.APIConnectionError;
    static APIConnectionTimeoutError = actual.APIConnectionTimeoutError;
    static RateLimitError = actual.RateLimitError;
    static InternalServerError = actual.InternalServerError;
    messages = { create: sdk.create };
    constructor(options: unknown) {
      sdk.options.push(options);
    }
  }
  return { ...actual, default: FakeAnthropic };
});

const { APIConnectionTimeoutError, BadRequestError, InternalServerError, RateLimitError } = await vi.importActual<typeof AnthropicSdk>("@anthropic-ai/sdk");

const ENV = {
  APP_ENV: "preview",
  AI_MAPPING_ENABLED: "true",
  AI_PROVIDER: "anthropic",
  AI_MODEL: "claude-haiku-5-5",
  AI_MONTHLY_BUDGET_USD: 10,
  AI_GATEWAY_BASE_URL: "https://gateway.ai.cloudflare.com/v1/account/kmen/anthropic",
  AI_GATEWAY_TOKEN: "test-gateway-token",
  ANTHROPIC_API_KEY: "test-key",
  RL_AI: { limit: () => Promise.resolve({ success: true }) },
} as unknown as AiEnv;

const REQUEST = { system: "system", user: "user", schema: { type: "object" } };

function message(stopReason: string, blocks: unknown[]) {
  return {
    model: "claude-haiku-5-5",
    stop_reason: stopReason,
    content: blocks,
    usage: { input_tokens: 3_000, output_tokens: 1_500, cache_read_input_tokens: 2_000, cache_creation_input_tokens: null },
  };
}

beforeEach(() => {
  sdk.create.mockReset();
  sdk.options.length = 0;
});

describe("anthropicModel", () => {
  it("calls Claude through the gateway with a cached system prompt, low effort and the JSON schema; no fallbacks", async () => {
    sdk.create.mockResolvedValueOnce(message("end_turn", [{ type: "thinking", thinking: "" }, { type: "text", text: '{"columns":[]}' }]));
    const reply = await anthropicModel(ENV).complete(REQUEST);
    expect(sdk.options[0]).toMatchObject({
      apiKey: "test-key",
      baseURL: ENV.AI_GATEWAY_BASE_URL,
      defaultHeaders: { "cf-aig-authorization": "Bearer test-gateway-token" },
      timeout: 20_000,
      maxRetries: 2,
    });
    const params = sdk.create.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(params).toMatchObject({
      model: "claude-haiku-5-5",
      max_tokens: 4_000,
      system: [{ type: "text", text: "system", cache_control: { type: "ephemeral" } }],
      messages: [{ role: "user", content: "user" }],
      output_config: { effort: "low", format: { type: "json_schema", schema: { type: "object" } } },
    });
    expect(params).not.toHaveProperty("fallbacks");
    expect(params).not.toHaveProperty("tools");
    expect(params).not.toHaveProperty("temperature");
    expect(reply).toEqual({
      stopReason: "end_turn",
      text: '{"columns":[]}',
      model: "claude-haiku-5-5",
      usage: { inputTokens: 3_000, outputTokens: 1_500, cacheReadTokens: 2_000, cacheWriteTokens: 0 },
    });
  });

  it("passes a refusal through with no text", async () => {
    sdk.create.mockResolvedValueOnce(message("refusal", []));
    expect(await anthropicModel(ENV).complete(REQUEST)).toMatchObject({ stopReason: "refusal", text: null });
  });

  it.each([
    ["timeout", new APIConnectionTimeoutError({ message: "timed out" })],
    ["rate_limited", new RateLimitError(429, {}, "rate limited", new Headers())],
    ["unavailable", new InternalServerError(500, {}, "overloaded", new Headers())],
    ["rejected", new BadRequestError(400, {}, "bad request", new Headers())],
  ])("classifies the SDK's typed errors: %s", async (kind, error) => {
    sdk.create.mockRejectedValueOnce(error);
    await expect(anthropicModel(ENV).complete(REQUEST)).rejects.toEqual(new ModelError(kind as ModelError["kind"]));
  });

  it("rethrows anything else", async () => {
    sdk.create.mockRejectedValueOnce(new TypeError("bug"));
    await expect(anthropicModel(ENV).complete(REQUEST)).rejects.toBeInstanceOf(TypeError);
  });
});
