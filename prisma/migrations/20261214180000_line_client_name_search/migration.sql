-- =============================================================================
-- Diacritic-insensitive inbox search over statement names (QA-10).
--
-- The inbox search compared the statement's client name as typed, so
-- "dvorak" did not find "Dvořák Pavel" while the book and client searches
-- did (04-screens §8). Like clients.name_search, the folded name is a
-- generated column from app.fold_czech, and the query is folded by the same
-- function. No index: the inbox search runs inside one organisation's open
-- exceptions of one month.
-- =============================================================================

ALTER TABLE public.statement_lines
  ADD COLUMN client_name_search text GENERATED ALWAYS AS (app.fold_czech(client_name_raw)) STORED;
