-- M2 statement import pipeline (ADR 0008).

-- Rows the browser skipped because of row errors: shown in the import summary
-- (04-screens §4 "2 přeskočeny kvůli chybě"), never imported.
ALTER TABLE "statement_imports" ADD COLUMN "skipped_row_count" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE public.statement_imports
  ADD CONSTRAINT statement_imports_skipped_chk CHECK (skipped_row_count BETWEEN 0 AND 200000);

-- Chunk n holds lines n·2000+1 … (n+1)·2000; at most 100 chunks per import.
ALTER TABLE public.import_chunks
  ADD CONSTRAINT import_chunks_index_chk CHECK (chunk_index BETWEEN 0 AND 99);

-- Received totals are what the chunks carried; they can never exceed what was declared.
ALTER TABLE public.statement_imports
  ADD CONSTRAINT statement_imports_received_chk CHECK (received_row_count BETWEEN 0 AND declared_row_count);
