import { asDistinctClient, expect, expectAccessible, inviteAdvisor, otherVisitor, PASSWORD, signUp, test, uniqueEmail } from "./fixtures";
import { seedBook } from "./book-seed";
import { seedInsurers } from "./statement-seed";

/** Deadlines (roadmap M7.1/M7.5, US-50/51): an advisor on a phone sees only their own book's deadlines. */

test.beforeEach(async ({ page, baseURL }) => {
  await asDistinctClient(page, baseURL);
});

test.describe.configure({ timeout: 120_000 });

test("an advisor sees only own deadlines, marks one done and undoes it", async ({ page, browser, baseURL }) => {
  const orgId = await signUp(page, { name: "Petra Dvořáková", org: "Javor & Partneři s.r.o.", email: uniqueEmail("deadlines") });
  await seedInsurers(orgId);
  const url = await inviteAdvisor(page, orgId, "Tomáš Krejčí");

  const advisor = await otherVisitor(browser, page, baseURL);
  await advisor.goto(url);
  await advisor.getByRole("link", { name: "Vytvořit účet" }).click();
  await advisor.getByLabel("Jméno a příjmení").fill("Tomáš Krejčí");
  await advisor.getByLabel("E-mail").fill(uniqueEmail("tomas"));
  await advisor.getByLabel("Heslo", { exact: true }).fill(PASSWORD);
  await advisor.getByRole("button", { name: "Vytvořit účet" }).click();
  await advisor.getByRole("button", { name: "Přijmout pozvánku" }).click({ timeout: 30_000 });
  await expect(advisor).toHaveURL(new RegExp(`/app/${orgId}$`));

  // Even indexes go to the house book, odd ones to Tomáš.
  await seedBook(orgId, 40);

  await advisor.goto(`/app/${orgId}/deadlines`);
  await expect(advisor.getByRole("heading", { name: "Termíny" })).toBeVisible();
  // Phones collapse the overdue section into one summary row (M9 review M5): open it like a user would.
  const overdueSummary = advisor.getByRole("button", { name: /^Po termínu \d+/ });
  if (await overdueSummary.isVisible()) {
    await overdueSummary.click();
  }
  const renewals = advisor.getByText(/^Odeslat výpověď: Testová Klientka/);
  await expect(renewals.first()).toBeVisible();
  for (const text of await renewals.allTextContents()) {
    const index = Number(text.slice(-4));
    expect(index % 2).toBe(1);
  }
  await expect(advisor.getByText(/^Výpis .* za /)).toHaveCount(0);
  await expectAccessible(advisor);

  const first = advisor.getByRole("listitem").filter({ hasText: "Odeslat výpověď" }).first();
  const sentence = (await first.getByText(/^Odeslat výpověď/).textContent()) ?? "";
  const done = first.getByRole("button", { name: "Hotovo" });
  const box = await done.boundingBox();
  if ((advisor.viewportSize()?.width ?? 1_000) < 768) {
    // Phone layout: swipe-free buttons of at least 44 px (US-50).
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  }
  await done.click();
  await expect(advisor.getByText("Označeno jako hotové.")).toBeVisible();
  await expect(advisor.getByRole("region").or(advisor.locator("section")).filter({ hasText: "Hotové tento měsíc" }).getByText(sentence)).toBeVisible();
  await advisor.getByRole("button", { name: "Zpět" }).click();
  await expect(advisor.getByText("Termín je znovu otevřený.")).toBeVisible();
});
