-- =============================================================================
-- Diacritic-insensitive client search (US-32, 04-screens §8: "Dvorakova"
-- finds "Dvořáková").
--
-- `unaccent` is not installed (and its dictionary-based function is not
-- IMMUTABLE), so the fold is a plain translate() over the Czech letters,
-- wrapped in one IMMUTABLE function. `clients.name_search` is generated from
-- it and carries its own trigram index, so a search folds the query with
-- `app.fold_czech(…)` and compares it with `name_search` — index-backed,
-- unlike a translate() over every row at query time.
-- =============================================================================

CREATE OR REPLACE FUNCTION app.fold_czech(p_value text) RETURNS text
  LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
  SET search_path = ''
AS $$
  SELECT pg_catalog.translate(p_value,
    'áäčďéěëíňóöřšťúůüýžÁÄČĎÉĚËÍŇÓÖŘŠŤÚŮÜÝŽ',
    'aacdeeeinoorstuuuyzAACDEEEINOORSTUUUYZ')
$$;

REVOKE ALL ON FUNCTION app.fold_czech(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.fold_czech(text) TO kmen_user;

ALTER TABLE public.clients
  ADD COLUMN name_search text GENERATED ALWAYS AS (app.fold_czech(display_name)) STORED;

CREATE INDEX clients_name_search_trgm_idx ON public.clients USING GIN (name_search gin_trgm_ops);
