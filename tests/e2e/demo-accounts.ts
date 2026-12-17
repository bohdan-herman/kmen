import { hashPassword } from "better-auth/crypto";
import { config as loadDotenv } from "dotenv";
import { Client } from "pg";

import { DEMO_ACCOUNT_KINDS, DEMO_ACCOUNTS, DEMO_ORG_NAME } from "../../src/shared/demo-accounts.ts";

loadDotenv({ path: ".env.db", quiet: true });

/**
 * What the nightly reset leaves behind, without the seed (test setup only,
 * as the owner role): the two demo accounts with the local demo password
 * and an empty demo organisation. The organisation is replaced only when
 * none exists, under the reset's own advisory lock, so the desktop and phone
 * projects never delete each other's demo mid-journey.
 */
export async function ensureDemo(password: string): Promise<void> {
  const url = process.env.DATABASE_URL_OWNER;
  if (url === undefined || url === "") {
    throw new Error("DATABASE_URL_OWNER is not set (.env.db)");
  }
  const hash = await hashPassword(password);
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtext('kmen.demo_reset'))");
    const ids: string[] = [];
    for (const kind of DEMO_ACCOUNT_KINDS) {
      const { email, name } = DEMO_ACCOUNTS[kind];
      const user = await client.query<{ id: string }>(
        `INSERT INTO auth.users (name, email, email_verified, updated_at) VALUES ($1, $2, true, now())
         ON CONFLICT (email) DO UPDATE SET email_verified = true RETURNING id`,
        [name, email],
      );
      const id = user.rows[0]?.id ?? "";
      const updated = await client.query("UPDATE auth.accounts SET password = $2, updated_at = now() WHERE user_id = $1 AND provider_id = 'credential'", [id, hash]);
      if (updated.rowCount === 0) {
        // One parameter type per placeholder: `$1` is the uuid; account_id is its text form.
        await client.query("INSERT INTO auth.accounts (user_id, account_id, provider_id, password, updated_at) VALUES ($1::uuid, $1::uuid::text, 'credential', $2, now())", [id, hash]);
      }
      ids.push(id);
    }
    const existing = await client.query("SELECT 1 FROM public.organizations WHERE kind = 'demo'");
    if (existing.rowCount === 0) {
      await client.query("SELECT app.demo_reset($1::uuid, $2::uuid, $3, $4, $5)", [ids[0], ids[1], DEMO_ORG_NAME, DEMO_ACCOUNTS.manager.name, DEMO_ACCOUNTS.advisor.name]);
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    await client.end();
  }
}
