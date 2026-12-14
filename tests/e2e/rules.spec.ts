import { asDistinctClient, expect, expectAccessible, signUp, test, uniqueEmail } from "./fixtures";
import { seedInsurers } from "./statement-seed";

/** Settings › Rules (roadmap M3.2, US-23) against the Worker build. */

test.beforeEach(async ({ page, baseURL }) => {
  await asDistinctClient(page, baseURL);
});

test("a manager sees each insurer's rules in plain words, tries a number and switches a rule off", async ({ page, problems }) => {
  const orgId = await signUp(page, { name: "Petra Dvořáková", org: "Javor & Partneři s.r.o.", email: uniqueEmail("rules") });
  await seedInsurers(orgId);
  await page.goto(`/app/${orgId}/settings/rules`);
  await expect(page.getByRole("heading", { level: 1, name: "Pravidla čísel smluv" })).toBeVisible();
  await expectAccessible(page);

  const skalni = page.getByRole("region", { name: /Skalní pojišťovna/ });
  const firstRule = skalni.getByRole("listitem").first();
  await expect(firstRule).toBeVisible();
  await skalni.getByRole("textbox", { name: "Vyzkoušet číslo smlouvy" }).fill("SK 0012345 01");
  await expect(skalni.getByText(/^SK 0012345 01 → /)).toBeVisible();

  await firstRule.getByRole("button", { name: "Vypnout" }).click();
  await expect(firstRule.getByText("vypnuto")).toBeVisible();
  // The change is optimistic: wait for the server's answer (the new rules version) before reloading.
  await expect(skalni.getByText("Verze pravidel 2")).toBeVisible();
  await page.reload();
  await expect(skalni.getByText("Verze pravidel 2")).toBeVisible();
  await expect(skalni.getByRole("listitem").first().getByRole("button", { name: "Zapnout" })).toBeVisible();
  await expectAccessible(page);
  expect(problems).toEqual([]);
});

test("a manager sees each insurer's mapping templates and deletes one no import used (QA-51)", async ({ page, problems }) => {
  const orgId = await signUp(page, { name: "Petra Dvořáková", org: "Javor & Partneři s.r.o.", email: uniqueEmail("templates") });
  await seedInsurers(orgId);
  await page.goto(`/app/${orgId}/settings/templates`);
  await expect(page.getByRole("heading", { level: 1, name: "Šablony" })).toBeVisible();
  await expectAccessible(page);

  const skalni = page.getByRole("region", { name: /Skalní pojišťovna/ });
  await expect(skalni.getByRole("row").nth(1)).toContainText("Nepoužita");
  await skalni.getByRole("button", { name: /^Smazat šablonu .*, verzi 1$/ }).click();
  const dialog = page.getByRole("alertdialog", { name: "Smazat šablonu?" });
  await expectAccessible(page);
  await dialog.getByRole("button", { name: "Smazat" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Šablona je smazaná." })).toBeVisible();
  await expect(skalni).toBeHidden();
  expect(problems).toEqual([]);
});
