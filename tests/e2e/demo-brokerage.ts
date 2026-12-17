import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { expect, type Page } from "@playwright/test";
import { config as loadDotenv } from "dotenv";
import { Client } from "pg";

import { addMonths, DEMO_SEED, insurancePeriod } from "../../src/features/demo/seed/brokerage.ts";
import { buildDemo, type Demo, statementLinesFor } from "../../src/features/demo/seed/demo.ts";
import { INSURERS } from "../../src/features/demo/seed/insurers.ts";
import { renderStatement } from "../../src/features/demo/seed/statements.ts";
import { RULES, TEMPLATES } from "../../src/features/demo/seed/templates.ts";

loadDotenv({ path: ".env.db", quiet: true });

/**
 * The demo brokerage for the inbox journeys (roadmap M4 acceptance): the
 * book of `buildDemo()` written as the owner role (adding a book has no
 * screen before M5 and the sandbox job's UI is M7.3), and the statements of
 * a month written to files that the journey imports through the real UI.
 * Test setup only: the owner URL never reaches the app.
 */

export const DEMO_ANCHOR = "2026-11";
/** The CZ-ZDPZ-50 cap seeded in legal_rules (60 months). */
const ZDPZ_CAP_MONTHS = 60;

const SPLITS: Readonly<Record<string, number>> = {
  "Tomáš Krejčí": 6_000,
  "Lenka Marková": 6_000,
  "Ondřej Svoboda": 5_500,
  "Jana Horáková": 4_000,
};

export function demo(): Demo {
  return buildDemo({ seed: DEMO_SEED, size: "demo", anchor: DEMO_ANCHOR, zdpzCapMonths: ZDPZ_CAP_MONTHS });
}

async function withOwner<T>(work: (client: Client) => Promise<T>): Promise<T> {
  const url = process.env.DATABASE_URL_OWNER;
  if (url === undefined || url === "") {
    throw new Error("DATABASE_URL_OWNER is not set (.env.db)");
  }
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    await client.end();
  }
}

async function ids(client: Client, sql: string, params: unknown[]): Promise<string[]> {
  const result = await client.query<{ id: string }>(sql, params);
  return result.rows.map((row) => row.id);
}

/** Inserts the demo book into `orgId` (insurers, templates, rules, agreements, advisors, splits, clients, policies). */
export async function seedDemoBook(orgId: string, book: Demo["book"]): Promise<void> {
  await withOwner(async (client) => {
    const owner = await client.query<{ user_id: string }>("SELECT user_id FROM public.memberships WHERE org_id = $1 AND role = 'owner' LIMIT 1", [orgId]);
    const ownerId = owner.rows[0]?.user_id ?? "";
    const insurerIds = new Map<string, string>();
    for (const insurer of INSURERS) {
      const created = await client.query<{ id: string }>(
        "INSERT INTO public.insurers (org_id, name, short_code, statement_day_of_month, updated_at) VALUES ($1, $2, $3, $4, now()) RETURNING id",
        [orgId, insurer.name, insurer.code, insurer.statementDay],
      );
      const id = created.rows[0]?.id ?? "";
      insurerIds.set(insurer.code, id);
      await client.query(
        "INSERT INTO public.mapping_templates (org_id, insurer_id, name, version, spec, is_default, created_by_id, updated_at) VALUES ($1, $2, $3, 1, $4, true, $5, now())",
        [orgId, id, TEMPLATES[insurer.code].name, JSON.stringify(TEMPLATES[insurer.code].spec), ownerId],
      );
      for (const [position, rule] of (RULES[insurer.code] ?? []).entries()) {
        await client.query(
          "INSERT INTO public.normalization_rules (org_id, insurer_id, position, op, arg, created_by_id, updated_at) VALUES ($1, $2, $3, $4::public.normalization_op, $5, $6, now())",
          [orgId, id, position + 1, rule.op, rule.arg ?? null, ownerId],
        );
      }
    }
    const insurerOf = (code: string) => insurerIds.get(code) ?? "";

    for (const agreement of book.agreements) {
      await client.query(
        `INSERT INTO public.commission_agreements (org_id, insurer_id, product_line, effective_from, effective_to, first_year_rate_bp, renewal_rate_bp,
                                                   acquisition_bp, clawback_method, clawback_window_months, legal_rule_code, updated_at)
         VALUES ($1, $2, $3::public.product_line, $4::date, $5::date, $6, $7, $8, $9::public.clawback_method, $10, $11, now())`,
        [
          orgId,
          insurerOf(agreement.code),
          agreement.productLine,
          agreement.effectiveFrom,
          agreement.effectiveTo,
          agreement.firstYearRateBp,
          agreement.renewalRateBp,
          agreement.acquisitionBp,
          agreement.clawbackMethod,
          agreement.clawbackWindowMonths,
          agreement.legalRuleCode,
        ],
      );
    }

    const advisorIds = await ids(
      client,
      `INSERT INTO public.advisors (org_id, display_name, is_house, updated_at)
       SELECT $1, name, house, now() FROM unnest($2::text[], $3::boolean[]) WITH ORDINALITY AS a(name, house, n) ORDER BY n RETURNING id`,
      [orgId, book.advisors.map((advisor) => advisor.name), book.advisors.map((advisor) => advisor.isHouse)],
    );
    for (const [index, advisor] of book.advisors.entries()) {
      const split = SPLITS[advisor.name];
      if (split !== undefined) {
        await client.query("INSERT INTO public.advisor_splits (org_id, advisor_id, split_bp, effective_from) VALUES ($1, $2, $3, '2019-01-01')", [
          orgId,
          advisorIds[index],
          split,
        ]);
      }
    }

    const clientIds = await ids(
      client,
      `INSERT INTO public.clients (org_id, advisor_id, kind, display_name, updated_at)
       SELECT $1, advisor, kind::public.client_kind, name, now()
       FROM unnest($2::uuid[], $3::text[], $4::text[]) WITH ORDINALITY AS c(advisor, kind, name, n) ORDER BY n RETURNING id`,
      [
        orgId,
        book.clients.map((item) => advisorIds[item.advisor] ?? ""),
        book.clients.map((item) => item.kind),
        book.clients.map((item) => item.name),
      ],
    );

    const reference = `${addMonths(book.options.anchor, 1)}-01`;
    const rows = book.policies.map((policy) => {
      const period = insurancePeriod(policy.start, policy.end ?? reference);
      const owner = book.clients[policy.client];
      return {
        client: clientIds[policy.client] ?? "",
        insurer: insurerOf(policy.code),
        advisor: advisorIds[owner?.advisor ?? 0] ?? "",
        productLine: policy.productLine,
        number: policy.number,
        key: policy.key,
        status: policy.end === null ? "active" : "ended",
        termKind: policy.termKind,
        start: policy.start,
        end: policy.end,
        endReason: policy.endReason,
        periodStart: period.start,
        periodEnd: period.end,
        frequency: policy.frequency,
        premium: policy.premiumAnnualMinor.toString(),
        vehicles: policy.vehicles,
      };
    });
    const column = <K extends keyof (typeof rows)[number]>(key: K) => rows.map((row) => row[key]);
    await client.query(
      `INSERT INTO public.policies (org_id, client_id, insurer_id, advisor_id, product_line, policy_number, policy_key, status, term_kind,
                                    start_date, end_date, end_reason, current_period_start, current_period_end, payment_frequency,
                                    premium_annual_minor, vehicle_count, updated_at)
       SELECT $1, c, i, a, pl::public.product_line, num, k, st::public.policy_status, tk::public.term_kind, s::date, e::date,
              er::public.end_reason, ps::date, pe::date, f::public.payment_frequency, p::bigint, v, now()
       FROM unnest($2::uuid[], $3::uuid[], $4::uuid[], $5::text[], $6::text[], $7::text[], $8::text[], $9::text[], $10::text[], $11::text[],
                   $12::text[], $13::text[], $14::text[], $15::text[], $16::text[], $17::int[])
            AS t(c, i, a, pl, num, k, st, tk, s, e, er, ps, pe, f, p, v)`,
      [
        orgId,
        column("client"),
        column("insurer"),
        column("advisor"),
        column("productLine"),
        column("number"),
        column("key"),
        column("status"),
        column("termKind"),
        column("start"),
        column("end"),
        column("endReason"),
        column("periodStart"),
        column("periodEnd"),
        column("frequency"),
        column("premium"),
        column("vehicles"),
      ],
    );
  });
}

/**
 * Writes the 11 statements of `month` to a fresh private directory and
 * returns their paths: `mkdtemp` picks an unpredictable name and creates it
 * with mode 0700, so no other local user can pre-create or read the files.
 */
export function writeDemoStatements(data: Demo, month: string): string[] {
  const dir = mkdtempSync(path.join(tmpdir(), `kmen-e2e-${month}-`));
  return INSURERS.map(({ code }) => {
    const statement = renderStatement(code, month, statementLinesFor(data, code, month));
    const file = path.join(dir, statement.fileName);
    writeFileSync(file, statement.bytes, { mode: 0o600, flag: "wx" });
    return file;
  });
}

async function pick(page: Page, files: string[]): Promise<void> {
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Vybrat soubory" }).filter({ visible: true }).first().click();
  await (await chooser).setFiles(files);
}

/** Imports the 11 statements of `month` through the import screen and waits until every file is matched. */
export async function importDemoMonth(page: Page, orgId: string, data: Demo, month: string): Promise<void> {
  await page.goto(`/app/${orgId}/statements/import?month=${month}`);
  await pick(page, writeDemoStatements(data, month));
  await page.getByRole("button", { name: "Importovat 11 výpisů" }).click();
  await expect(page.getByRole("table", { name: "Výsledek párování po souborech" }).getByRole("row")).toHaveCount(12, { timeout: 240_000 });
}
