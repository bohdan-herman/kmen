import type { Browser, Page } from "@playwright/test";

import { asDistinctClient, expect, expectAccessible, PASSWORD, signUp, stubTurnstile, test, uniqueEmail } from "./fixtures";

test.beforeEach(async ({ page, baseURL }) => {
  await asDistinctClient(page, baseURL);
});

// Two visitors, each through sign-up and Better Auth: longer than the default 30 s.
test.describe.configure({ timeout: 60_000 });

/** A second, independent visitor (own cookies, own client IP), with the same device profile. */
async function otherVisitor(browser: Browser, page: Page, baseURL: string | undefined): Promise<Page> {
  const viewport = page.viewportSize();
  const context = await browser.newContext({ baseURL, viewport, isMobile: viewport !== null && viewport.width < 768, hasTouch: viewport !== null && viewport.width < 768 });
  await stubTurnstile(context);
  const visitor = await context.newPage();
  await asDistinctClient(visitor, baseURL);
  return visitor;
}

/** Owner creates an advisor invitation for a new advisor identity and returns the link. */
async function inviteAdvisor(page: Page, orgId: string, advisorName: string): Promise<string> {
  await page.goto(`/app/${orgId}/settings/members`);
  await page.getByRole("button", { name: "Pozvat" }).click();
  const dialog = page.getByRole("dialog", { name: "Nová pozvánka" });
  // Advisor is the default role (04 §11.1).
  await dialog.getByLabel("Jméno poradce").fill(advisorName);
  await dialog.getByRole("button", { name: "Vytvořit odkaz" }).click();
  const ready = page.getByRole("dialog", { name: "Odkaz je připravený" });
  const link = ready.getByTestId("invite-link");
  await expect(link).toHaveText(/\/invite\/[A-Za-z0-9_-]{43}$/);
  await expect(ready.getByRole("button", { name: "Kopírovat odkaz" })).toBeFocused();
  await expect(ready.getByText("Odkaz platí 7 dní a jde použít jednou.", { exact: false })).toBeVisible();
  return (await link.textContent()) ?? "";
}

test.describe("invitations (US-02)", () => {
  test("owner invites an advisor; the advisor signs up from the link, joins, and sees only what advisors may", async ({ page, browser, baseURL, problems }) => {
    const orgId = await signUp(page, { name: "Petra Dvořáková", org: "Javor & Partneři s.r.o.", email: uniqueEmail("owner") });
    const url = await inviteAdvisor(page, orgId, "Tomáš Krejčí");
    await expectAccessible(page);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("heading", { name: "Čekající pozvánky" })).toBeVisible();
    await expect(page.getByText("Tomáš Krejčí", { exact: true })).toBeVisible();

    const advisor = await otherVisitor(browser, page, baseURL);
    await advisor.goto(url);
    await expect(advisor.getByText("Petra Dvořáková vás zve do organizace Javor & Partneři s.r.o. jako poradce Tomáš Krejčí.")).toBeVisible();
    await expectAccessible(advisor);
    await advisor.getByRole("link", { name: "Vytvořit účet" }).click();
    await expect(advisor.getByLabel("Název organizace")).toHaveCount(0);
    await advisor.getByLabel("Jméno a příjmení").fill("Tomáš Krejčí");
    await advisor.getByLabel("E-mail").fill(uniqueEmail("tomas"));
    await advisor.getByLabel("Heslo", { exact: true }).fill(PASSWORD);
    await advisor.getByRole("button", { name: "Vytvořit účet" }).click();
    await advisor.getByRole("button", { name: "Přijmout pozvánku" }).click({ timeout: 30_000 });
    // Accepting redirects inside a server action: a client-side navigation without a load event.
    await expect(advisor).toHaveURL(new RegExp(`/app/${orgId}$`));
    await expect(advisor.getByRole("heading", { name: "Vítejte v Kmeni." })).toBeVisible();
    await expect(advisor.getByText("Až manažer nahraje první výpisy", { exact: false })).toBeVisible();

    // Advisors do not manage members or the organisation.
    await advisor.goto(`/app/${orgId}/settings/members`);
    await expect(advisor.getByText("Tuto část vidí jen vlastník organizace.", { exact: false })).toBeVisible();
    await advisor.goto(`/app/${orgId}/settings/organization`);
    await expect(advisor.getByText("Tuto část vidí jen vlastník organizace.", { exact: false })).toBeVisible();

    // The link worked once.
    await advisor.goto(url);
    await expect(advisor.getByText("Pozvánka už byla použita.")).toBeVisible();

    await page.reload();
    await expect(page.getByText("Tomáš Krejčí").filter({ visible: true }).first()).toBeVisible();
    await expect(page.getByText("Žádné čekající pozvánky.")).toBeVisible();
    expect(problems).toEqual([]);
    await advisor.context().close();
  });

  test("labels an invitation «Pro koho» and revokes it by that label", async ({ page }) => {
    const orgId = await signUp(page, { name: "Petra Dvořáková", org: "Kancelář Dvořáková", email: uniqueEmail("label") });
    await page.goto(`/app/${orgId}/settings/members`);
    await page.getByRole("button", { name: "Pozvat" }).click();
    const dialog = page.getByRole("dialog", { name: "Nová pozvánka" });
    await dialog.getByRole("button", { name: /Role/ }).click();
    await page.getByRole("option", { name: "Manažer" }).click();
    await dialog.getByLabel(/Pro koho/).fill("Lenka Marková");
    await dialog.getByRole("button", { name: "Vytvořit odkaz" }).click();
    await expect(page.getByRole("dialog", { name: "Odkaz je připravený" })).toBeVisible();
    await page.keyboard.press("Escape");
    const pending = page.getByRole("region", { name: "Čekající pozvánky" });
    await expect(pending.getByText("Lenka Marková", { exact: true })).toBeVisible();
    await pending.getByRole("button", { name: "Zrušit pozvánku" }).click();
    await expect(page.getByText("Pozvánka zrušena: Lenka Marková.").filter({ visible: true })).toBeVisible();
  });

  test("explains invalid links", async ({ page }) => {
    await page.goto("/invite/not-a-real-token");
    await expect(page.getByText("Tento odkaz s pozvánkou neplatí.", { exact: false })).toBeVisible();
    await expectAccessible(page);
  });
});

test.describe("members (04-screens §11)", () => {
  test("owner changes a role and removes a member", async ({ page, browser, baseURL }) => {
    const orgId = await signUp(page, { name: "Ondřej Svoboda", org: "Kancelář Svoboda", email: uniqueEmail("os") });
    const url = await inviteAdvisor(page, orgId, "Jana Horáková");
    await page.keyboard.press("Escape");
    const advisor = await otherVisitor(browser, page, baseURL);
    await advisor.goto(url);
    await advisor.getByRole("link", { name: "Vytvořit účet" }).click();
    await advisor.getByLabel("Jméno a příjmení").fill("Jana Horáková");
    await advisor.getByLabel("E-mail").fill(uniqueEmail("jana"));
    await advisor.getByLabel("Heslo", { exact: true }).fill(PASSWORD);
    await advisor.getByRole("button", { name: "Vytvořit účet" }).click();
    await advisor.getByRole("button", { name: "Přijmout pozvánku" }).click({ timeout: 30_000 });
    // Accepting redirects inside a server action: a client-side navigation without a load event.
    await expect(advisor).toHaveURL(new RegExp(`/app/${orgId}$`));
    await advisor.context().close();

    await page.reload();
    await page.waitForLoadState("load");
    const role = page.getByRole("button", { name: /Role pro Jana Horáková/ }).filter({ visible: true });
    await role.click();
    await page.getByRole("menuitemradio", { name: "Manažer" }).click();
    await expect(role).toHaveText(/Manažer/);
    await expect(page.getByText("Role změněna na Manažer.").filter({ visible: true })).toBeVisible();
    await page.reload();
    await expect(page.getByRole("button", { name: /Role pro Jana Horáková/ }).filter({ visible: true })).toHaveText(/Manažer/);

    // Making someone an owner asks first.
    await page.getByRole("button", { name: /Role pro Jana Horáková/ }).filter({ visible: true }).click();
    await page.getByRole("menuitemradio", { name: "Vlastník" }).click();
    const promote = page.getByRole("alertdialog", { name: "Přidat vlastníka?" });
    await expect(promote).toBeVisible();
    await promote.getByRole("button", { name: "Zrušit" }).click();

    await page.getByRole("button", { name: "Odebrat Jana Horáková" }).filter({ visible: true }).click();
    const confirm = page.getByRole("alertdialog", { name: "Odebrat člena?" });
    await expect(confirm.getByText("Jana Horáková ztratí přístup do organizace.", { exact: false })).toBeVisible();
    await expectAccessible(page);
    await confirm.getByRole("button", { name: "Odebrat člena" }).click();
    await expect(page.getByText("Člen odebrán: Jana Horáková.").filter({ visible: true })).toBeVisible();
    await expect(page.getByRole("button", { name: /Role pro Jana Horáková/ })).toHaveCount(0);
  });

  test("answers another tenant's organisation with 404, never 403", async ({ page, browser, baseURL }) => {
    const theirs = await signUp(page, { name: "Cizí Vlastník", org: "Cizí kancelář", email: uniqueEmail("foreign") });
    const visitor = await otherVisitor(browser, page, baseURL);
    await signUp(visitor, { name: "Zvědavý Uživatel", org: "Moje kancelář", email: uniqueEmail("curious") });
    for (const path of ["", "/settings/members", "/settings/profile"]) {
      const response = await visitor.goto(`/app/${theirs}${path}`);
      expect(response?.status()).toBe(404);
      await expect(visitor.getByRole("heading", { name: "Stránka nenalezena." })).toBeVisible();
    }
    expect((await visitor.goto("/app/not-a-uuid"))?.status()).toBe(404);
    await visitor.context().close();
  });
});

test.describe("organisation settings", () => {
  test("deletes the organisation only after its name is typed", async ({ page }) => {
    const orgId = await signUp(page, { name: "Mazací Vlastník", org: "Kancelář na smazání", email: uniqueEmail("delete") });
    await page.goto(`/app/${orgId}/settings/organization`);
    await page.getByRole("button", { name: "Smazat organizaci…" }).click();
    const dialog = page.getByRole("alertdialog");
    const confirmName = dialog.getByLabel("Pro potvrzení napište: Kancelář na smazání");
    await confirmName.fill("Kancelář");
    await dialog.getByRole("button", { name: "Smazat organizaci natrvalo" }).click();
    await expect(dialog.getByText("Název nesouhlasí.", { exact: false })).toBeVisible();
    // What was typed stays (02 §11).
    await expect(confirmName).toHaveValue("Kancelář");
    await expectAccessible(page);
    await confirmName.fill("Kancelář na smazání");
    await dialog.getByRole("button", { name: "Smazat organizaci natrvalo" }).click();
    await page.waitForURL(/\/app\/new$/);
    await expect(page.getByText("Zatím nejste členem žádné organizace.", { exact: false })).toBeVisible();
    expect((await page.goto(`/app/${orgId}`))?.status()).toBe(404);
  });

  test("creates another organisation and switches to it", async ({ page }) => {
    await signUp(page, { name: "Dvojí Vlastník", org: "První kancelář", email: uniqueEmail("two") });
    await page.goto("/app/new");
    await expectAccessible(page);
    await page.getByLabel("Název organizace").fill("Druhá kancelář");
    await page.getByRole("button", { name: "Založit organizaci" }).click();
    await page.waitForURL(/\/app\/[0-9a-f-]{36}$/);
    await page.waitForLoadState("load");
    await page.getByRole("button", { name: /Přepnout organizaci/ }).filter({ visible: true }).click();
    await expect(page.getByRole("menuitem", { name: /První kancelář/ })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: /Druhá kancelář/ })).toBeVisible();
    await expectAccessible(page);
  });

  test("profile and organisation pages pass axe", async ({ page }) => {
    const orgId = await signUp(page, { name: "Axe Vlastník", org: "Axe kancelář", email: uniqueEmail("axe") });
    for (const path of ["/settings/members", "/settings/profile", "/settings/organization"]) {
      await page.goto(`/app/${orgId}${path}`);
      await expectAccessible(page);
    }
  });
});
