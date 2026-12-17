-- =============================================================================
-- Every stored original lives under its organisation's canonical prefix
-- (SEC-05, ADR 0007).
--
-- The nightly sweep deletes the R2 prefixes of organisations that no longer
-- exist, comparing them with ids as Postgres prints them (lower case). A key
-- built from an upper-cased id would look orphaned and its originals would be
-- deleted while the organisation still exists. The app now builds keys from
-- the canonical id only; this check makes any other key impossible to store.
-- =============================================================================

ALTER TABLE public.statement_files
  ADD CONSTRAINT statement_files_r2_key_prefix
  CHECK (starts_with(r2_key, 'org/' || org_id::text || '/'));
