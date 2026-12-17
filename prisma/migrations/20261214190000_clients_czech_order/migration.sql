-- =============================================================================
-- Clients in Czech alphabetical order (QA-04).
--
-- The client list orders and pages by display_name in the database's default
-- collation, which differs between the local container (en_US) and Neon, and
-- neither is Czech: Čapek sorted before Cibulka, Ždárský before Zeman, and
-- Chalupa among the C's. The column now carries the ICU Czech collation, so
-- ORDER BY and the keyset comparisons (display_name > cursor) agree with each
-- other and with the members list (Intl.Collator "cs"). The collation is
-- deterministic, so equality is unchanged.
--
-- name_search is generated from display_name and must be dropped while the
-- column changes; it is re-created with its trigram index exactly as in
-- 20261209161000_client_name_search.
-- =============================================================================

DROP INDEX public.clients_name_search_trgm_idx;
ALTER TABLE public.clients DROP COLUMN name_search;

ALTER TABLE public.clients ALTER COLUMN display_name TYPE text COLLATE "cs-CZ-x-icu";

ALTER TABLE public.clients
  ADD COLUMN name_search text GENERATED ALWAYS AS (app.fold_czech(display_name)) STORED;
CREATE INDEX clients_name_search_trgm_idx ON public.clients USING GIN (name_search gin_trgm_ops);
