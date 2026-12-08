# ADR 0012 — AI integration: Claude suggests a column mapping for an unseen statement layout

- Status: accepted (2026-12-08) — milestone M8, model `claude-haiku-5-5`, spend
  cap USD 10/month. M8 is the last feature milestone before hardening and a cut
  candidate if time runs out (after US-33).
- Date: 2026-12-08

## Context

Kmen reconciles money. Matching, payouts and deadlines must be deterministic,
reproducible and auditable, so no model sits on those paths, and the product
has no chat. One place benefits from a model without making
the product depend on it: when an insurer changes its export, the column mapper
starts empty. A deterministic header-synonym dictionary covers known layouts
("číslo smlouvy", "č. pojistky", "provize", "částka", "období"…); an unseen
layout still needs 2–5 minutes of manual mapping.

The task is small, structured and latency-sensitive (a header row and a few
sample rows in, a short JSON mapping out) — a fit for a fast, low-cost model.

Facts (bundled `claude-api` skill — model table cached 2026-11-03, Claude Haiku
5.5 migration notes; Cloudflare docs verified 2026-12-08):
- **`claude-haiku-5-5`**: $0.10 / $0.50 per million input/output tokens when the
  prompt is ≤ 100K tokens ($0.50 / $2.50 above); cache reads 0.1× input; 1M
  context, 128K max output. Adaptive thinking is **on by default**; depth is set
  with `output_config.effort` (`low`…`max`, default `medium`); thinking tokens
  count toward `max_tokens`; thinking text is omitted by default, so content is
  read by block `type`, never by position. Non-default sampling parameters and
  assistant prefill return 400.
- **Refusals:** safety classifiers can return HTTP 200 with
  `stop_reason: "refusal"` and `stop_details.category`; **there is no
  server-side fallback for Claude Haiku 5.5** — do not send the `fallbacks`
  parameter; handle the refusal in our code.
- **Structured outputs:** `client.messages.parse()` with
  `output_config.format = zodOutputFormat(schema)`; `parsed_output` can be null
  and must be guarded. SDK retries 408/409/429/5xx twice by default; typed errors
  (`RateLimitError`, `APIConnectionError`, `APIError`).
- **Prompt caching:** minimum cacheable prefix listed as 512 tokens for this
  model generation (to re-check in the prompt-caching docs before relying on it);
  5-minute TTL.
- **AI Gateway:** base URL `https://gateway.ai.cloudflare.com/v1/{account_id}/{gateway_id}/anthropic`,
  provider key in `x-api-key`, gateway token in `cf-aig-authorization: Bearer …`;
  new gateways are authenticated by default
  ([Anthropic via AI Gateway](https://developers.cloudflare.com/ai-gateway/usage/providers/anthropic/),
  [authentication](https://developers.cloudflare.com/ai-gateway/configuration/authentication/)).

## Decision

- **Feature:** "Suggest mapping" button in the import mapper, behind
  `AI_MAPPING_ENABLED`. It pre-fills the mapping form with per-field confidence
  badges; **nothing is applied until the user saves** (no side effect from model
  output).
- **Data minimisation in the browser:** the request carries header rows and at
  most 10 sample rows, **masked before leaving the tab**: text that is not a
  header becomes shape-preserving (`Novák Jan` → `Aaaaa Aaa`, `LP-0012345/2` →
  `AA-9999999/9`); amounts and dates stay (they identify format, not people).
  The server re-checks the payload (≤ 16 KB, ≤ 40 columns, ≤ 12 rows) with zod.
- **Call:** server route `POST /api/ai/suggest-mapping` →
  `@anthropic-ai/sdk` → AI Gateway (authenticated) → Claude. Model
  **`claude-haiku-5-5`** (from `AI_MODEL`), `thinking` left adaptive,
  `output_config.effort: "low"`, structured output schema = the mapping spec's
  zod schema restricted to column indexes that exist, `max_tokens` 4,000 (room
  for thinking), timeout 20 s, `maxRetries` 2, **no `fallbacks` parameter**.
  Branch on `stop_reason` first: `refusal` → "suggestion unavailable, map
  manually"; `max_tokens` → one retry at the same effort, then manual. The
  stable system prompt (instructions + field glossary) carries `cache_control`;
  it pays off only when a user maps several files within 5 minutes.
- **Prompt-injection stance:** header and sample cells are untrusted data inside
  a delimited block; the model has **no tools**, its only output is the schema;
  the server validates every referenced column index and field; the UI shows the
  suggestion as editable.
- **Cost controls:** Workers Rate Limiting 10 requests / 60 s per org; at most
  30 suggestions per org per day and **USD 10 per month globally**
  (`AI_MONTHLY_BUDGET_USD`), enforced from `ai_usage` before each call (tokens ×
  list price, recorded after each call); an Anthropic Console spend limit as the
  hard backstop.
- **Observability:** log model, tokens, cost estimate, latency, stop reason and
  org id — never cell contents. AI Gateway logging configured to not store
  bodies, or short retention.

Estimated cost per suggestion: ~3k input + ~1.5k output (incl. thinking) ≈
USD 0.001, so the USD 10 cap is far above expected use; the per-org daily limit
is the practical guard.

## Consequences

Good: an unseen layout goes from minutes of manual mapping to a review of a
pre-filled form; contained blast radius (no tools, schema-bound output, user
confirmation); negligible cost.

Bad: one more secret and an external dependency; a small model may mislabel
ambiguous columns — confidence badges and the live preview make that visible.

## Fallback

Feature flag off → manual mapping with the synonym dictionary (always present).
AI Gateway down → call the Anthropic API directly (same SDK, default base URL).
If the golden-set eval over the 11 layouts shows Haiku 5.5 below an acceptable
hit rate, raise `effort` first; switching `AI_MODEL` to a larger model is a
config change plus a budget review.
