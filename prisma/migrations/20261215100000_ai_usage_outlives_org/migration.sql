-- =============================================================================
-- AI usage outlives its organisation (security re-check SEC-24).
--
-- The per-user daily cap (app.ai_calls_today_by_current_user, SEC-06) and the
-- global monthly budget (app.ai_spend_this_month_micro_usd) both count rows of
-- ai_usage, which were deleted with their organisation. An owner could spend
-- an organisation's suggestions, delete it and start again without limit.
-- Usage rows now stay with org_id set to NULL: the caps still count them, and
-- no member reads them any more (the select policy needs the current
-- organisation). The row holds no document content, only counts and cost.
-- =============================================================================

ALTER TABLE "ai_usage" DROP CONSTRAINT "ai_usage_org_id_fkey";
ALTER TABLE "ai_usage" ALTER COLUMN "org_id" DROP NOT NULL;
ALTER TABLE "ai_usage" ADD CONSTRAINT "ai_usage_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "organizations"("id") ON DELETE SET NULL ON UPDATE CASCADE;
