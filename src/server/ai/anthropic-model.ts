import "server-only";

import Anthropic from "@anthropic-ai/sdk";

import type { AiEnv } from "./env";
import { type MappingModel, ModelError, type ModelReply, type ModelRequest } from "./model";

/** ADR 0012: a short structured answer with room for adaptive thinking. */
const MAX_TOKENS = 4_000;
const TIMEOUT_MS = 20_000;
const MAX_RETRIES = 2;

/**
 * Claude through the authenticated Cloudflare AI Gateway. Thinking stays adaptive (Claude Haiku 5.5
 * default) at low effort; there is no `fallbacks` parameter for this model,
 * so a refusal comes back as `stop_reason: "refusal"` for the caller to
 * handle. The system prompt carries `cache_control` (stable prefix).
 */
export function anthropicModel(env: AiEnv): MappingModel {
  const client = new Anthropic({
    apiKey: env.ANTHROPIC_API_KEY ?? null,
    // env.ts requires the gateway URL and token whenever this provider is enabled.
    baseURL: env.AI_GATEWAY_BASE_URL ?? null,
    defaultHeaders: { "cf-aig-authorization": `Bearer ${env.AI_GATEWAY_TOKEN ?? ""}` },
    timeout: TIMEOUT_MS,
    maxRetries: MAX_RETRIES,
  });
  return {
    name: env.AI_MODEL,
    async complete(request: ModelRequest): Promise<ModelReply> {
      let message: Anthropic.Message;
      try {
        message = await client.messages.create({
          model: env.AI_MODEL,
          max_tokens: MAX_TOKENS,
          system: [{ type: "text", text: request.system, cache_control: { type: "ephemeral" } }],
          messages: [{ role: "user", content: request.user }],
          output_config: { effort: "low", format: { type: "json_schema", schema: request.schema } },
        });
      } catch (error) {
        throw classify(error);
      }
      const text = message.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("");
      return {
        stopReason: message.stop_reason ?? "unknown",
        text: text === "" ? null : text,
        model: message.model,
        usage: {
          inputTokens: message.usage.input_tokens,
          outputTokens: message.usage.output_tokens,
          cacheReadTokens: message.usage.cache_read_input_tokens ?? 0,
          cacheWriteTokens: message.usage.cache_creation_input_tokens ?? 0,
        },
      };
    },
  };
}

/** Most specific first (the SDK has already retried 408/409/429/5xx twice). */
function classify(error: unknown): unknown {
  if (error instanceof Anthropic.APIConnectionTimeoutError) {
    return new ModelError("timeout");
  }
  if (error instanceof Anthropic.RateLimitError) {
    return new ModelError("rate_limited");
  }
  if (error instanceof Anthropic.APIConnectionError || error instanceof Anthropic.InternalServerError) {
    return new ModelError("unavailable");
  }
  if (error instanceof Anthropic.APIError) {
    // 400/401/403/404/413: our request or our configuration; logged by its class, never its message.
    return new ModelError("rejected");
  }
  return error;
}
