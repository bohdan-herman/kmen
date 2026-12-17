/**
 * The one model call Kmen makes (ADR 0012), behind a small interface so the
 * suggestion logic is tested with fakes and the SDK stays in one adapter.
 * No tools, no conversation: a system prompt, one user message, a JSON
 * schema for the answer.
 */

export interface ModelRequest {
  system: string;
  user: string;
  /** JSON Schema for `output_config.format`. */
  schema: Record<string, unknown>;
}

export interface ModelUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

export interface ModelReply {
  /** The API's `stop_reason` (`end_turn`, `max_tokens`, `refusal`, …). */
  stopReason: string;
  /** Concatenated text blocks; null when the answer had none. */
  text: string | null;
  usage: ModelUsage;
  model: string;
}

/** Expected failures of the call, already classified; anything else is a bug and throws. */
export type ModelErrorKind = "timeout" | "rate_limited" | "unavailable" | "rejected";

export class ModelError extends Error {
  constructor(readonly kind: ModelErrorKind) {
    super(kind);
    this.name = "ModelError";
  }
}

export interface MappingModel {
  readonly name: string;
  complete(request: ModelRequest): Promise<ModelReply>;
}
