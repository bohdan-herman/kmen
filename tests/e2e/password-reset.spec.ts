import type { Browser, Page } from "@playwright/test";

import { asDistinctClient, expect, expectAccessible, inviteAdvisor, otherVisitor, PASSWORD, signUp, test, uniqueEmail } from "./fixtures";

test.beforeEach(async ({ page, baseURL }) => {
  await asDistinctClient(page, baseURL);
});

// Two visitors, each through sign-up and Better Auth: longer than the default 30 s.
test.describe.configure({ timeout: 90_000 });

const NEW_PASSWORD = "kůň skáče přes 4 ploty";

/** Owner's organisation with Jana Horáková as an advisor; returns Jana's page and e-mail. */
async function teamWithAdvisor(page: Page, browser: Browser, baseURL: string | undefined) {
  const orgId = await signUp(page, { name: "Petra Dvořáková", org: "Kancelář Dvořáková", email: uniqueEmail("owner") });
  const invite = await inviteAdvisor(page, orgId, "Jana Horáková");
  await page.keyboard.press("Escape");
  const email = uniqueEmail("jana");
  const advisor = await otherVisitor(browser, page, baseURL);
  await advisor.goto(invite);
  await advisor.getByRole("link", { name: "Vytvořit účet" }).click();
  await advisor.getByLabel("Jméno a příjmení").fill("Jana Horáková");
  await advisor.getByLabel("E-mail").fill(email);
  await advisor.getByLabel("Heslo", { exact: true }).fill(PASSWORD);
  await advisor.getByRole("button", { name: "Vytvořit účet" }).click();
  await advisor.getByRole("button", { name: "Přijmout pozvánku" }).click({ timeout: 30_000 });
  await expect(advisor).toHaveURL(new RegExp(`/app/${orgId}$`));
  return { orgId, advisor, email };
}

async function requestResetLink(page: Page, orgId: string) {
  await page.goto(`/app/${orgId}/settings/members`);
  await page.getByRole("button", { name: "Odkaz pro obnovení hesla pro Jana Horáková" }).filter({ visible: true }).click();
  const confirm = page.getByRole("alertdialog", { name: "Vytvořit odkaz pro obnovení hesla?" });
  await expect(confirm.getByText("Odkaz platí 24 hodin a jde použít jednou.", { exact: false })).toBeVisible();
  await confirm.getByRole("button", { name: "Vytvořit odkaz" }).click();
}

test.describe("password reset links (04-screens §11.1, ADR 0017)", () => {
  test("owner issues a link; the member sets a new password, is signed out everywhere, and the link works once", async ({
    page,
    browser,
    baseURL,
    problems,
  }) => {
    const { orgId, advisor, email } = await teamWithAdvisor(page, browser, baseURL);

    await requestResetLink(page, orgId);
    const ready = page.getByRole("dialog", { name: "Odkaz je připravený" });
    const link = ready.getByTestId("reset-link");
    await expect(link).toHaveText(/\/reset-password#[A-Za-z0-9_-]{43}$/);
    await expect(ready.getByRole("button", { name: "Kopírovat odkaz" })).toBeFocused();
    await expectAccessible(page);
    const url = (await link.textContent()) ?? "";

    // The member is still signed in on this device; the link ends that session too.
    await advisor.goto(url);
    await expect(advisor.getByText(`Nastavujete heslo pro účet ${email}.`)).toBeVisible();
    await expect(advisor).toHaveURL(/\/reset-password$/);
    await expectAccessible(advisor);
    await advisor.getByLabel("Nové heslo", { exact: true }).fill(NEW_PASSWORD);
    await advisor.getByRole("button", { name: "Nastavit heslo" }).click();
    await expect(advisor.getByText("Heslo je nastavené.", { exact: false })).toBeVisible();

    await advisor.goto(`/app/${orgId}`);
    await expect(advisor).toHaveURL(/\/sign-in/);
    await advisor.getByLabel("E-mail").fill(email);
    await advisor.getByLabel("Heslo", { exact: true }).fill(PASSWORD);
    await advisor.getByRole("button", { name: "Přihlásit se" }).click();
    await expect(advisor.getByText("E-mail nebo heslo nesouhlasí.")).toBeVisible();
    await advisor.getByLabel("Heslo", { exact: true }).fill(NEW_PASSWORD);
    await advisor.getByRole("button", { name: "Přihlásit se" }).click();
    await expect(advisor).toHaveURL(new RegExp(`/app/${orgId}$`), { timeout: 30_000 });

    await advisor.goto(url);
    await expect(advisor.getByText("Tento odkaz pro obnovení hesla neplatí.", { exact: false })).toBeVisible();
    expect(problems).toEqual([]);
    await advisor.context().close();
  });

  test("refuses a member who also belongs to an organisation the owner does not own", async ({ page, browser, baseURL }) => {
    const { orgId, advisor } = await teamWithAdvisor(page, browser, baseURL);
    await advisor.goto("/app/new");
    await advisor.getByLabel("Název organizace").fill("Vlastní kancelář Jany");
    await advisor.getByRole("button", { name: "Založit organizaci" }).click();
    await expect(advisor).toHaveURL(/\/app\/[0-9a-f-]{36}$/);
    await advisor.context().close();

    await requestResetLink(page, orgId);
    await expect(page.getByRole("alert").filter({ hasText: "Tento člen je i v organizaci, kterou nevlastníte." })).toBeVisible();
    await expect(page.getByTestId("reset-link")).toHaveCount(0);
  });

  test("explains a link without a valid token", async ({ page }) => {
    await page.goto("/reset-password#not-a-token");
    await expect(page.getByText("Tento odkaz pro obnovení hesla neplatí.", { exact: false })).toBeVisible();
    await expect(page).toHaveURL(/\/reset-password$/);
    await expectAccessible(page);
  });
});
