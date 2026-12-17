import { config as loadDotenv } from "dotenv";
import { Client } from "pg";

import { INSURERS } from "../../src/features/demo/seed/insurers.ts";
import { RULES, TEMPLATES } from "../../src/features/demo/seed/templates.ts";

// Local runs read the owner URL from `.env.db`; CI sets it in the job.
loadDotenv({ path: ".env.db", quiet: true });

/**
 * Gives a freshly signed-up organisation the 11 fictional insurers, their
 * mapping templates and Skalní's policy-number rules, as the owner role.
 * Adding insurers has no screen before M5; the e2e journeys need them now.
 * Test setup only: the owner URL never reaches the app.
 */
export async function seedInsurers(orgId: string): Promise<Record<string, string>> {
  const url = process.env.DATABASE_URL_OWNER;
  if (url === undefined || url === "") {
    throw new Error("DATABASE_URL_OWNER is not set (.env.db)");
  }
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    await client.query("BEGIN");
    const owner = await client.query<{ user_id: string }>("SELECT user_id FROM public.memberships WHERE org_id = $1 AND role = 'owner' LIMIT 1", [orgId]);
    const ownerId = owner.rows[0]?.user_id;
    if (ownerId === undefined) {
      throw new Error(`organisation ${orgId} has no owner`);
    }
    const ids: Record<string, string> = {};
    for (const insurer of INSURERS) {
      const created = await client.query<{ id: string }>(
        "INSERT INTO public.insurers (org_id, name, short_code, statement_day_of_month, updated_at) VALUES ($1, $2, $3, $4, now()) RETURNING id",
        [orgId, insurer.name, insurer.code, insurer.statementDay],
      );
      const id = created.rows[0]?.id ?? "";
      ids[insurer.code] = id;
      const template = TEMPLATES[insurer.code];
      await client.query(
        "INSERT INTO public.mapping_templates (org_id, insurer_id, name, version, spec, is_default, created_by_id, updated_at) VALUES ($1, $2, $3, 1, $4, true, $5, now())",
        [orgId, id, template.name, JSON.stringify(template.spec), ownerId],
      );
      for (const [position, rule] of (RULES[insurer.code] ?? []).entries()) {
        await client.query(
          "INSERT INTO public.normalization_rules (org_id, insurer_id, position, op, arg, created_by_id, updated_at) VALUES ($1, $2, $3, $4::public.normalization_op, $5, $6, now())",
          [orgId, id, position + 1, rule.op, rule.arg ?? null, ownerId],
        );
      }
    }
    await client.query("COMMIT");
    return ids;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    await client.end();
  }
}
