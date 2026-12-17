import type { Locator, Page } from "@playwright/test";

import { asDistinctClient, expect, inviteAdvisor, otherVisitor, PASSWORD, settled, signUp, test, uniqueEmail } from "./fixtures";

/**
 * The phone tab bar (03 §25.3, M9 review B1): four role items plus *Více*
 * for managers, four items for advisors with the rest in the user menu.
 * Every destination is reachable in at most two taps at 375 px, in both
 * languages, and no screen is wider than the phone.
 */

const PHONE = { width: 375, height: 812 };

test.use({ viewport: PHONE });

test.beforeEach(async ({ page, baseURL }) => {
  await asDistinctClient(page, baseURL);
});

test.describe.configure({ timeout: 120_000 });

function tabBar(page: Page): Locator {
  return page.getByRole("navigation", { name: /^(Hlavní navigace|Main navigation)$/ }).filter({ visible: true });
}

async function expectInsideViewport(control: Locator): Promise<void> {
  const box = await control.boundingBox();
  expect(box, (await control.textContent()) ?? "").not.toBeNull();
  expect(box?.x ?? -1).toBeGreaterThanOrEqual(0);
  expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(PHONE.width);
  expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(PHONE.height);
}

async function expectNoSidewaysScroll(page: Page): Promise<void> {
  await page.waitForLoadState("load");
  expect(await page.evaluate(() => document.documentElement.scrollWidth), page.url()).toBeLessThanOrEqual(PHONE.width);
}

test("a manager reaches every destination in at most two taps, in Czech and in English", async ({ page, isMobile, problems }) => {
  test.skip(!isMobile, "the tab bar is the phone's navigation");
  const orgId = await signUp(page, { name: "Petra Dvořáková", org: "Javor & Partneři s.r.o.", email: uniqueEmail("tabbar") });
  const base = `/app/${orgId}`;

  const bar = tabBar(page);
  await expect(bar.getByRole("link")).toHaveCount(4);
  for (const name of ["Výjimky", "Kmen", "Termíny", "Výplaty"]) {
    await expectInsideViewport(bar.getByRole("link", { name }));
  }
  await expectInsideViewport(bar.getByRole("button", { name: "Více" }));

  // One tap: the four items in the bar.
  for (const [name, path] of [
    ["Výjimky", "/exceptions"],
    ["Kmen", "/book"],
    ["Termíny", "/deadlines"],
    ["Výplaty", "/periods"],
  ] as const) {
    await page.goto(base);
    await bar.getByRole("link", { name }).click();
    await expect(page).toHaveURL(new RegExp(`${base}${path}(\\?.*)?$`));
    await expectNoSidewaysScroll(page);
  }

  // Two taps: *Více*, then the destination in the sheet.
  for (const [name, path] of [
    ["Přehled", ""],
    ["Výpisy", "/statements"],
    ["Klienti", "/clients"],
    ["Nastavení", "/settings/members"],
  ] as const) {
    await page.goto(`${base}/deadlines`);
    await bar.getByRole("button", { name: "Více" }).click();
    const sheet = page.getByRole("dialog", { name: "Více" });
    // Measured where it comes to rest, not mid-slide.
    await settled(page);
    await expectInsideViewport(sheet);
    await sheet.getByRole("link", { name }).click();
    await expect(page).toHaveURL(new RegExp(`${base}${path}(\\?.*)?$`));
    await expect(sheet).toHaveCount(0);
    await expectNoSidewaysScroll(page);
  }

  // The language lives in the sheet too; English labels still fit.
  await bar.getByRole("button", { name: "Více" }).click();
  await page.getByRole("dialog", { name: "Více" }).getByRole("button", { name: "English" }).click();
  await expect(bar.getByRole("link", { name: "Exceptions" })).toBeVisible();
  for (const name of ["Exceptions", "Book", "Deadlines", "Payouts"]) {
    await expectInsideViewport(bar.getByRole("link", { name }));
  }
  await expectInsideViewport(bar.getByRole("button", { name: "More" }));
  await bar.getByRole("button", { name: "More" }).click();
  await expect(page.getByRole("dialog", { name: "More" }).getByRole("link", { name: "Statements" })).toBeVisible();
  expect(problems).toEqual([]);
});

test("an advisor has four items and the rest in the user menu", async ({ page, browser, baseURL, isMobile, problems }) => {
  test.skip(!isMobile, "the tab bar is the phone's navigation");
  const orgId = await signUp(page, { name: "Petra Dvořáková", org: "Javor & Partneři s.r.o.", email: uniqueEmail("tabbar-owner") });
  const url = await inviteAdvisor(page, orgId, "Tomáš Krejčí");

  const advisor = await otherVisitor(browser, page, baseURL);
  await advisor.goto(url);
  await advisor.getByRole("link", { name: "Vytvořit účet" }).click();
  await advisor.getByLabel("Jméno a příjmení").fill("Tomáš Krejčí");
  await advisor.getByLabel("E-mail").fill(uniqueEmail("tabbar-advisor"));
  await advisor.getByLabel("Heslo", { exact: true }).fill(PASSWORD);
  await advisor.getByRole("button", { name: "Vytvořit účet" }).click();
  await advisor.getByRole("button", { name: "Přijmout pozvánku" }).click({ timeout: 30_000 });
  const base = `/app/${orgId}`;
  await expect(advisor).toHaveURL(new RegExp(`${base}$`));

  const bar = tabBar(advisor);
  await expect(bar.getByRole("link")).toHaveCount(4);
  await expect(bar.getByRole("button", { name: "Více" })).toHaveCount(0);
  for (const [name, path] of [
    ["Přehled", ""],
    ["Termíny", "/deadlines"],
    ["Výplaty", "/payouts"],
    ["Kmen", "/book"],
  ] as const) {
    await expectInsideViewport(bar.getByRole("link", { name }));
    await advisor.goto(`${base}/book`);
    await bar.getByRole("link", { name }).click();
    await expect(advisor).toHaveURL(new RegExp(`${base}${path}(\\?.*)?$`));
    await expectNoSidewaysScroll(advisor);
  }

  for (const [name, path] of [
    ["Výjimky", "/exceptions"],
    ["Klienti", "/clients"],
    ["Nastavení", "/settings/profile"],
  ] as const) {
    await advisor.goto(base);
    await advisor.getByRole("button", { name: /Uživatelská nabídka/ }).filter({ visible: true }).click();
    // The menu's header is the advisor's long test e-mail: it truncates instead of widening the menu.
    await settled(advisor);
    await expectInsideViewport(advisor.getByRole("menu"));
    await advisor.getByRole("menuitem", { name }).click();
    await expect(advisor).toHaveURL(new RegExp(`${base}${path}(\\?.*)?$`));
    await expectNoSidewaysScroll(advisor);
  }
  expect(problems).toEqual([]);
});

test("the theme chosen in Více is rendered by the server on the next page (M9 review B1, 02 §2.1)", async ({ page, isMobile, problems }) => {
  test.skip(!isMobile, "the tab bar is the phone's navigation");
  const orgId = await signUp(page, { name: "Petra Dvořáková", org: "Javor & Partneři s.r.o.", email: uniqueEmail("theme") });
  await tabBar(page).getByRole("button", { name: "Více" }).click();
  const sheet = page.getByRole("dialog", { name: "Více" });
  await sheet.getByRole("button", { name: "Tmavý" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect.poll(async () => (await page.context().cookies()).find((cookie) => cookie.name === "kmen-theme")?.value).toBe("dark");
  await page.goto(`/app/${orgId}/book`);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  expect(problems).toEqual([]);
});
