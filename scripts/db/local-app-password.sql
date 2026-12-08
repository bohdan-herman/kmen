-- Local and CI databases only: gives the runtime login role the password used
-- by wrangler.jsonc's `localConnectionString` and the integration tests.
-- Deployed environments set their own password by hand (docs/infra/cloudflare.md).
ALTER ROLE kmen_app WITH PASSWORD 'kmen_app_local_only';
