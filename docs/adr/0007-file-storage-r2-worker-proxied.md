# ADR 0007 — File storage: Cloudflare R2, uploads and downloads proxied by the Worker

- Status: accepted
- Date: 2026-12-08

## Context

Insurer statements (XLSX/CSV, typically 50 KB – 5 MB, at most 15 MB) are parsed
in the browser ([ADR 0008](0008-statement-parsing-in-browser-web-worker.md)), but
the original file is the legal source of truth for a reconciliation: it must be
kept, downloadable by managers, hashed, and re-parseable on the server if ever
needed. Supabase Storage is gone ([ADR 0001](0001-backend-neon-and-own-api.md)).

Facts verified on 2026-12-08 ([R2 pricing](https://developers.cloudflare.com/r2/pricing/),
[presigned URLs](https://developers.cloudflare.com/r2/api/s3/presigned-urls/),
[Workers API](https://developers.cloudflare.com/r2/api/workers/workers-api-reference/),
[limits](https://developers.cloudflare.com/r2/platform/limits/),
[data location](https://developers.cloudflare.com/r2/reference/data-location/),
[data security](https://developers.cloudflare.com/r2/reference/data-security/)):
- Free tier 10 GB-month, 1M Class A and 10M Class B operations per month, free
  egress; objects encrypted at rest (AES-256-GCM) by default.
- The Workers binding supports `put` (with `sha256` integrity), `get`, `head`,
  `delete`, multipart; it **cannot** create presigned URLs (those need the S3
  API with an access key). Presigned PUT can lock `Content-Type` but has no
  documented size limit and needs a bucket CORS policy.
- Worker request bodies up to 100 MB on Free/Pro zones; 128 MB isolate memory.
- EU jurisdiction buckets (`--jurisdiction eu`) keep data in the EU; the
  jurisdiction cannot be changed after creation.

## Considered options

1. **Worker-proxied upload/download through the R2 binding** — chosen.
2. Presigned PUT/GET via the S3 API (aws4fetch) — direct-to-R2, but needs an R2
   access key secret, a CORS policy, a post-upload `head()` size check, and
   cannot run server-side content checks before the object exists.
3. Do not store files — rejected: no audit trail, no re-parse.

## Decision

- Bucket `kmen-statements` (production) and `kmen-statements-preview`, both
  `--jurisdiction eu`, private, no public access, no custom domain.
- **Register, then upload:** `POST /api/statements` creates (or returns, by
  `(org_id, sha256)`) a `statement_files` row in state `uploading`;
  `PUT /api/statements/{fileId}/content` takes the raw body. The handler
  authorises (manager/owner of the file's org, file in state `uploading`),
  enforces `Content-Length ≤ 15 MiB`, checks magic bytes (`PK\x03\x04` for XLSX;
  for CSV: no NUL bytes in the first 64 KB), computes SHA-256 while streaming,
  compares it with the hash the browser declared, then `put()`s with `sha256`
  integrity and `httpMetadata.contentType` from an allowlist, and marks the row
  `stored`. Object key: `org/{orgId}/statements/{fileId}/{sha256}.{xlsx|csv}` —
  unguessable without the ids and never exposed to the client. Imports reference
  the file row ([ADR 0008](0008-statement-parsing-in-browser-web-worker.md)).
- **Download:** `GET /api/files/{fileId}` — authorises through an RLS-protected
  `statement_files` lookup in `withUserTx`, then streams `get()` with
  `Content-Disposition: attachment`, `X-Content-Type-Options: nosniff`,
  `Cache-Control: private, no-store`.
- **Least privilege:** the Worker uses only the binding; **no R2 S3 API keys
  exist** in the MVP.
- **Lifecycle:** files of discarded imports are deleted by the daily Cron after
  7 days; when an organisation is deleted, its prefix is deleted by a queued job.
  Retention for live files: kept while the organisation exists (configurable
  later).

## Consequences

Good: no extra secret, no CORS, content checks before the object exists, and
authorisation reuses RLS. 15 MB × a few hundred uploads per month is negligible
for Worker CPU (hashing is native WebCrypto, streamed).

Bad: uploads count against Worker requests and wall time (fine at this size);
very large files (> 50 MB) would need multipart.

## Fallback

Presigned PUT (option 2) behind the same `statement_files` row, if Worker body
handling becomes a problem or files grow past 50 MB: add an R2 API token scoped
to the one bucket (Object Read & Write), CORS for the app origin with `PUT` and
`Content-Type`, and a mandatory `head()` size/type check before the import is
accepted.

## How this maps to AWS

R2 binding → S3 via the AWS SDK with an IAM role scoped to one bucket prefix;
presigned URLs work the same way.
