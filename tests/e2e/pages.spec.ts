import { expect, expectAccessible, test } from "./fixtures";

test.describe("landing page", () => {
  test("renders in Czech by default, without CSP violations or console errors", async ({ page, problems }) => {
    const response = await page.goto("/");
    expect(response?.status()).toBe(200);
    await expect(page.locator("html")).toHaveAttribute("lang", "cs");
    await expect(page.getByRole("heading", { level: 1, name: "Kmen" })).toBeVisible();
    await expect(page.getByText("Odsouhlasení provizí pro nezávislé pojišťovací makléře:")).toBeVisible();
    await page.waitForLoadState("networkidle");
    expect(problems).toEqual([]);
  });

  test("switches to English from the locale cookie", async ({ page, context, baseURL }) => {
    await context.addCookies([{ name: "kmen-locale", value: "en", url: baseURL ?? "" }]);
    await page.goto("/");
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.getByText("Commission reconciliation for independent insurance brokers:")).toBeVisible();
  });

  test("uses the self-hosted IBM Plex Sans", async ({ page }) => {
    await page.goto("/");
    const family = await page.locator("body").evaluate((body) => getComputedStyle(body).fontFamily);
    expect(family).toMatch(/IBM Plex Sans|plex/i);
  });

  test("offers a skip link as the first tab stop", async ({ page, isMobile }) => {
    test.skip(isMobile, "keyboard navigation is a desktop path");
    await page.goto("/");
    await page.keyboard.press("Tab");
    const skip = page.getByRole("link", { name: "Přeskočit na obsah" });
    await expect(skip).toBeFocused();
    await expect(skip).toBeVisible();
  });

  test("passes axe (WCAG 2.2 AA)", async ({ page }) => {
    await page.goto("/");
    await expectAccessible(page);
  });
});

test.describe("not-found page", () => {
  test("answers 404 with the designed copy", async ({ page, problems }) => {
    const response = await page.goto("/this/does/not/exist");
    expect(response?.status()).toBe(404);
    await expect(page.getByRole("heading", { level: 1, name: "Stránka nenalezena." })).toBeVisible();
    await expect(page.getByRole("link", { name: "Přejít na přehled" })).toHaveAttribute("href", "/app");
    await page.waitForLoadState("networkidle");
    expect(problems).toEqual([]);
  });

  test("passes axe (WCAG 2.2 AA)", async ({ page }) => {
    await page.goto("/this/does/not/exist");
    await expectAccessible(page);
  });
});
