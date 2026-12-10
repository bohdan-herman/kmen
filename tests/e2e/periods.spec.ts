import { DEMO_ANCHOR, demo, importDemoMonth, seedDemoBook } from "./demo-brokerage";
import { asDistinctClient, expect, expectAccessible, signUp, test, uniqueEmail } from "./fixtures";

/**
 * Closing a period (roadmap M6, US-40…42): the demo brokerage's waiting
 * month imported through the UI, the period's preview, the close with the
 * write-off of the remaining exceptions, the read-only snapshot view with
 * the payout CSV, and the payouts view behind an advisor's total.
 */

test.beforeEach(async ({ page, baseURL }) => {
  await asDistinctClient(page, baseURL);
});

// Seeding 7,000 policies and importing 11 statements.
test.describe.configure({ timeout: 600_000 });

test("a manager closes the month into payouts and exports them", async ({ page, problems, isMobile }) => {
  test.skip(isMobile, "the close flow is the manager's desktop journey");
  const orgId = await signUp(page, { name: "Petra Dvořáková", org: "Javor & Partneři s.r.o.", email: uniqueEmail("periods") });
  await seedDemoBook(orgId, demo().book);
  await importDemoMonth(page, orgId, demo(), DEMO_ANCHOR);

  await page.goto(`/app/${orgId}/periods`);
  await expect(page.getByRole("heading", { level: 1, name: "Období a výplaty" })).toBeVisible();
  await expectAccessible(page);
  await page.getByRole("link", { name: "Uzavřít listopad 2026" }).click();

  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/Listopad\s2026 · otevřené/);
  // Only the waiting month is imported (closing needs no earlier open month), so the 12 lines Přístav
  // re-sends from October have nothing to duplicate and match: 247 − 12 open, 5,547 of 5,712 matched.
  await expect(page.getByText(/Řádky 5\s712 · spárováno 97,1\s% · otevřené výjimky 235/)).toBeVisible();
  const preview = page.getByTestId("advisor-payouts");
  await expect(preview.getByRole("row")).toHaveCount(5 + 2);
  await expectAccessible(page);

  await page.getByRole("button", { name: "Uzavřít období" }).click();
  const dialog = page.getByRole("alertdialog", { name: "Uzavřít listopad 2026?" });
  await expect(dialog).toContainText(/Zbývá 235 otevřených výjimek/);
  await expect(dialog.getByRole("button", { name: "Uzavřít listopad 2026" })).toBeDisabled();
  await expectAccessible(page);
  await dialog.getByRole("radio", { name: "Odepsat je a uzavřít" }).check();
  await dialog.getByRole("button", { name: "Uzavřít listopad 2026" }).click();
  await expect(page.getByText("Listopad 2026 uzavřen. Výplaty uloženy.")).toBeVisible({ timeout: 60_000 });

  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/Listopad\s2026 · uzavřené/);
  await expect(page.getByText(/^Uzavřeno .* · Petra Dvořáková · výplaty jsou neměnné\.$/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Uzavřít období" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Vytvořit úpravu" })).toHaveCount(0);
  const total = (await page.getByTestId("payouts-total").textContent()) ?? "";

  const exportLink = page.getByRole("link", { name: "Exportovat výplaty (CSV)" });
  const csv = await page.request.get((await exportLink.getAttribute("href")) ?? "");
  expect(csv.status()).toBe(200);
  expect(csv.headers()["content-type"]).toBe("text/csv; charset=utf-8");
  expect(csv.headers()["content-disposition"]).toMatch(/^attachment; filename="vyplaty-2026-11\.csv"/);
  expect(csv.headers()["cache-control"]).toBe("private, no-store");
  const body = await csv.text();
  expect(body.startsWith('﻿"Poradce";"Období";"Podíl (%)"')).toBe(true);
  expect(body.split("\r\n").filter((line) => line !== "")).toHaveLength(1 + 5);

  // The list now shows the month closed with its payouts.
  await page.goto(`/app/${orgId}/periods`);
  const row = page.getByTestId("period-row").filter({ hasText: "Listopad 2026" });
  await expect(row).toContainText("uzavřené");
  await expect(row).toContainText(total.trim());

  // Behind an advisor's total: the payouts view with the lines.
  await page.goto(`/app/${orgId}/periods`);
  await row.getByRole("link").click();
  await page.getByRole("link", { name: "Řádky za poradce Tomáš Krejčí" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Výplaty — Tomáš Krejčí");
  await expect(page.getByText("Období je uzavřené, výplata je neměnná.")).toBeVisible();
  await expect(page.getByRole("table").first().getByRole("row").nth(1)).toBeVisible();
  await expectAccessible(page);
  expect(problems).toEqual([]);
});

test("a brokerage without statements gets the periods' first-run state", async ({ page, problems, isMobile }) => {
  test.skip(isMobile, "covered on desktop");
  const orgId = await signUp(page, { name: "Petra Dvořáková", org: "Javor & Partneři s.r.o.", email: uniqueEmail("periods-empty") });
  await page.goto(`/app/${orgId}/periods`);
  await expect(page.getByRole("heading", { name: "Zatím žádná období" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Importovat výpisy" })).toHaveAttribute("href", `/app/${orgId}/statements/import`);
  await expectAccessible(page);
  expect(problems).toEqual([]);
});
