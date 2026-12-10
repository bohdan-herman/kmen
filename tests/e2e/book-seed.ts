import { config as loadDotenv } from "dotenv";
import { Client } from "pg";

loadDotenv({ path: ".env.db", quiet: true });

/**
 * A book for e2e journeys: `count` policies of fictional clients at the
 * organisation's first insurer, spread over its advisors, with period ends
 * across the next year so renewal windows have members. The notice dates are
 * the plain 6-week rule minus 7 days (test data, not the app's computation).
 * Owner role, test setup only: the owner URL never reaches the app.
 */
export async function seedBook(orgId: string, count: number): Promise<{ policyIds: string[]; advisorIds: string[] }> {
  const url = process.env.DATABASE_URL_OWNER;
  if (url === undefined || url === "") {
    throw new Error("DATABASE_URL_OWNER is not set (.env.db)");
  }
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    await client.query("BEGIN");
    const insurer = await client.query<{ id: string }>("SELECT id FROM public.insurers WHERE org_id = $1 ORDER BY short_code LIMIT 1", [orgId]);
    const insurerId = insurer.rows[0]?.id;
    if (insurerId === undefined) {
      throw new Error("seed insurers first");
    }
    const advisors = await client.query<{ id: string }>("SELECT id FROM public.advisors WHERE org_id = $1 AND active ORDER BY is_house DESC, display_name", [orgId]);
    const advisorIds = advisors.rows.map((row) => row.id);
    const policyIds: string[] = [];
    for (let index = 0; index < count; index += 1) {
      const advisorId = advisorIds[index % advisorIds.length] ?? "";
      const created = await client.query<{ id: string }>(
        "INSERT INTO public.clients (org_id, advisor_id, kind, display_name, updated_at) VALUES ($1, $2, 'person', $3, now()) RETURNING id",
        [orgId, advisorId, `Testová Klientka ${String(index).padStart(4, "0")}`],
      );
      const number = `LP-${String(1_000_000 + index).padStart(7, "0")}`;
      const policy = await client.query<{ id: string }>(
        `INSERT INTO public.policies (org_id, client_id, insurer_id, advisor_id, product_line, policy_number, policy_key, status, term_kind,
           start_date, current_period_start, current_period_end, notice_deadline, send_by_date, payment_frequency, premium_annual_minor, vehicle_count, updated_at)
         SELECT $1, $2, $3, $4, 'motor_liability', $5, $6, 'active', 'indefinite',
           e - 729, e - 364, e, e - 42, e - 49, 'annual', $7, 1, now()
         FROM (SELECT (current_date + ($8::int % 360) + 20) AS e) d
         RETURNING id`,
        [orgId, created.rows[0]?.id, insurerId, advisorId, number, number.replace(/\D/g, "").replace(/^0+/, ""), 300_000 + index * 100, index * 7],
      );
      policyIds.push(policy.rows[0]?.id ?? "");
    }
    await client.query("COMMIT");
    return { policyIds, advisorIds };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    await client.end();
  }
}
