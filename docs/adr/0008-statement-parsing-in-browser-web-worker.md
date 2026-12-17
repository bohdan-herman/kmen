# ADR 0008 — Statement parsing in a browser Web Worker (signature choice)

- Status: accepted
- Date: 2026-12-08

## Context

Every month a brokerage receives one commission statement per insurer. Each
insurer has its own layout ([docs/04-domain-and-seed-data.md](../04-domain-and-seed-data.md)
defines 11): XLSX with merged two-row headers and title rows, CSV in UTF-8 or
**Windows-1250**, `;` or `,` delimiters, numbers like `1 234,50` / `1.234,50` /
`(1 234,50)` / `1 234,50-`, dates like `1.2.2026` or Excel serials, footer
totals. A batch is up to ~50,000 rows across 11 files (~6 MB).

Parsing on the server would cost Worker CPU and memory (128 MB per isolate) for
work the user's machine does in a second, and would make the import feel slow.
Parsing on the main thread would freeze the UI.

Facts verified on 2026-12-08:
- Turbopack bundles `new Worker(new URL('./x.ts', import.meta.url))` as a project
  file ([lazy loading](https://nextjs.org/docs/app/guides/lazy-loading),
  [Turbopack](https://nextjs.org/docs/app/api-reference/turbopack)); Next 16.2
  fixed the worker `blob://` bootstrap ([16.2 post](https://nextjs.org/blog/next-16-2-turbopack)).
- **SheetJS CE 0.20.3** (Apache-2.0) is distributed from `cdn.sheetjs.com`; the
  npm registry's `xlsx` is stuck at **0.18.5**, affected by CVE-2023-30533
  (prototype pollution, fixed 0.19.3) and CVE-2024-22363 (ReDoS, fixed 0.20.2)
  ([installation](https://docs.sheetjs.com/docs/getting-started/installation/frameworks),
  [advisories](https://cdn.sheetjs.com/advisories/)). It exposes merged ranges
  as `ws["!merges"]` ([merges](https://docs.sheetjs.com/docs/csf/features/merges))
  and documents Web Worker use ([worker demo](https://docs.sheetjs.com/docs/demos/bigdata/worker)).
  Last release: July 2024.
- **ExcelJS** 4.4.0 (2023) is effectively unmaintained and has 13 unpatched
  advisories published 2026-11-13 ([GitHub advisories](https://github.com/advisories?query=exceljs)).
- **read-excel-file** 9.3.x (MIT) is actively maintained, XLSX only, merged
  cells undocumented ([repo](https://github.com/catamphetamine/read-excel-file)).
- **Papa Parse** 5.7.1 (MIT) streams CSV with `chunk`; versions below 5.7.1 have
  a quadratic-time DoS (GHSA-2m3w-6mh6-8j3w); its `worker: true` is a no-op
  inside our own worker and would need `worker-src blob:`
  ([advisory](https://github.com/advisories/GHSA-2m3w-6mh6-8j3w), [docs](https://www.papaparse.com/docs)).
- `TextDecoder('windows-1250')` is required by the WHATWG Encoding Standard and
  available in workers ([Encoding](https://encoding.spec.whatwg.org/#names-and-labels)).

## Considered options

1. **Parse in a module Web Worker in the browser; send normalised rows** — chosen.
2. Parse in the Worker request handler — CPU/memory bound, slow feedback.
3. Parse in a Queue consumer from R2 — no live preview; minutes of latency.
4. Parse on the main thread with yielding — jank on 50k rows.

## Decision

- **Isomorphic parser package** `src/features/imports/parser/` — pure
  TypeScript, no DOM, no Node APIs: `decode` → `readSheet` → `locateHeader` →
  `mapRows` → `normalise` → `validate`. The mapping spec (sheet, header rows,
  merged-header fill, skip rules, column → field, number/date/sign formats) is a
  zod schema shared with the server and stored per insurer as a
  `mapping_template`.
- **Runtime:** a module worker `parser.worker.ts`, created on the import route
  only; the file's `ArrayBuffer` is **transferred** (zero-copy). A typed message
  protocol (discriminated union: `progress`, `preview`, `chunk`, `errors`,
  `done`, `failed`); no Comlink (low maintenance, unnecessary).
- **Libraries:** SheetJS CE **0.20.3 from the official CDN tarball**, pinned with
  its integrity hash in the lockfile (never the npm `xlsx` 0.18.5); Papa Parse
  **≥ 5.7.1** called directly inside our worker. CSV bytes are decoded by us:
  UTF-8 BOM → UTF-8; else `TextDecoder('utf-8', { fatal: true })`; on failure
  `windows-1250`; the user can override. SheetJS's 470 KB codepage module is not
  loaded.
- **Defensive limits in the worker:** file ≤ 15 MiB; XLSX zip central directory
  checked before parsing (total uncompressed ≤ 150 MiB, ≤ 50 sheets); ≤ 200,000
  rows per file; 30 s watchdog → `worker.terminate()`; cell text truncated at
  1,000 chars; the raw-cells snapshot kept per row is capped at 2 KB.
- **Upload protocol:** rows go out in chunks of **2,000** (≈ 600 KB JSON, hard cap
  1 MiB per request), two in flight, each `PUT /api/imports/{id}/chunks/{n}` with
  `Idempotency-Key: {importId}:{n}:{sha256(chunk)}`. The import declares
  `rowCount`, `chunkCount`, `amountTotalMinor` and the file SHA-256 up front;
  `complete` succeeds only if the server's counts and sums agree. A dropped
  connection resumes by asking the server which chunks it has.
- **The server never trusts the browser:** every row is re-validated with the
  same zod schema; `policy_key` is recomputed with the same normaliser and the
  insurer's rules; line numbers must fall in the chunk's range; totals must
  match. The original file is uploaded to R2 in parallel
  ([ADR 0007](0007-file-storage-r2-worker-proxied.md)).
- **Budgets** (checked in CI with Playwright on the 11-file, ~50k-row fixture):
  parse ≤ 3.0 s on the GitHub runner, ≤ 2.0 s on an M1-class laptop; no main-thread
  long task > 50 ms during parse and upload; worker chunk ≤ 300 KB gzip, loaded
  only on the import route.

## Consequences

Good: instant column-mapping preview with row-level errors before anything is
uploaded; near-zero server CPU for parsing; a clean, testable pure module
(property tests for number and date parsing); a strong performance story.

Bad: SheetJS's ESM build is large and not tree-shakable (bundle budget above);
SheetJS releases are infrequent — supply-chain watch in CI; client-computed data
must be re-validated (by design).

## Fallbacks

1. **Library:** the parser reads sheets through a `SheetReader` interface. If
   SheetJS gets an unpatched advisory or blows the bundle budget, swap XLSX
   reading to `read-excel-file` and implement merged-header fill from the sheet
   XML (spike before switching: merged-cell support is undocumented).
2. **Runtime:** because the parser is isomorphic, the **same module can run in
   the Queue consumer** reading the file from R2 (Paid CPU up to 5 min, 128 MB:
   fine for ≤ 15 MB files). Used if a browser lacks module workers, and later for
   statements that arrive by e-mail. Not built in the MVP; a contract test runs
   the parser under Node in CI to keep it runtime-neutral.

## Update: as built in M2 (2026-12-09)

- The worker (`src/features/imports/worker/parser.worker.ts`) keeps each
  dropped file's bytes and rows until `release`; the page re-reads it for a
  different mapping or CSV encoding without a second upload. The page side
  (`components/parser-client.ts`) answers a hung request after 30 s with
  `timeout`, terminates the worker and gives a fresh one the files it needs on
  the next request.
- Since 2026-12-17 the page side keeps a pool of up to two workers (one per
  core beside the page's thread), started when the picker opens or files are
  dragged over; files are read one per worker in the order dropped, a file
  stays with the worker that read it, and a hung worker fails only its own
  files. The worker reads only messages from its own port that match the
  protocol schema.
- `SheetReader` exists as `parser/sheetjs-reader.ts`, the only module allowed
  to import `xlsx` (lint rule), so the fallback library stays a one-file swap.
- A header the synonyms do not recognise falls back to the first row with at
  least three text cells (`guessHeader`), so the mapper opens on the likely
  header instead of row 1.
- The policy-key normaliser is shared code (`src/shared/policy-key.ts`): the
  worker shows the key in the preview and the server recomputes it.
- Chunks stay ≤ 1 MiB by trimming raw snapshots from the end of a row only
  when a full chunk would not fit; mapped fields are never trimmed.
- Nothing is uploaded before the manager presses Import (the e2e journey
  asserts no `/api/` request while previewing).
