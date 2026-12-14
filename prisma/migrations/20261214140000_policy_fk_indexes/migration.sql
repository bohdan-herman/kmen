-- =============================================================================
-- Indexes on the foreign keys that reference policies(id) by id alone.
--
-- Deleting a policy — every policy of an organisation, when the nightly demo
-- reset or an owner deletes it — makes Postgres check each referencing table
-- for that policy id. statement_lines had only (org_id, policy_id, period),
-- which a lookup by policy_id alone cannot use, and exceptions and
-- adjustments had none, so each deleted policy scanned those tables in full:
-- the reset of a 7,000-policy demo over a few hundred thousand lines ran past
-- its 50 s statement limit. deadline_actions cascades on the same key.
-- =============================================================================

CREATE INDEX "statement_lines_policy_id_idx" ON "statement_lines"("policy_id");
CREATE INDEX "exceptions_policy_id_idx" ON "exceptions"("policy_id");
CREATE INDEX "adjustments_policy_id_idx" ON "adjustments"("policy_id");
CREATE INDEX "deadline_actions_policy_id_idx" ON "deadline_actions"("policy_id");
