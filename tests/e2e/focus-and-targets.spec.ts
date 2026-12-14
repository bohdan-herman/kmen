import type { Locator, Page } from "@playwright/test";

import { asDistinctClient, expect, signUp, test, uniqueEmail } from "./fixtures";

test.beforeEach(async ({ page, baseURL }) => {
  await asDistinctClient(page, baseURL);
});

/** Presses Tab until `target` has focus (bounded), the way a keyboard user gets there. */
async function tabTo(page: Page, target: Locator): Promise<void> {
  for (let i = 0; i < 40; i += 1) {
    if (await target.evaluate((element) => element === document.activeElement)) {
      return;
    }
    await page.keyboard.press("Tab");
  }
  throw new Error("target never received keyboard focus");
}

async function outlineStyle(target: Locator): Promise<string> {
  return target.evaluate((element) => getComputedStyle(element).outlineStyle);
}

test.describe("keyboard focus is visible (M1 review B1)", () => {
  test("on the org switcher, the user menu, the role control and dialog selects", async ({ page, isMobile }) => {
    test.skip(isMobile, "keyboard paths are desktop paths");
    const orgId = await signUp(page, { name: "Fokus Vlastník", org: "Fokus s.r.o.", email: uniqueEmail("focus") });
    await page.waitForLoadState("load");
    for (const name of [/Přepnout organizaci/, /Uživatelská nabídka/]) {
      const trigger = page.getByRole("button", { name }).filter({ visible: true });
      await tabTo(page, trigger);
      expect(await outlineStyle(trigger), String(name)).toBe("solid");
    }
    await page.goto(`/app/${orgId}/settings/members`);
    await page.waitForLoadState("load");
    await page.getByRole("button", { name: "Pozvat" }).focus();
    await page.keyboard.press("Enter");
    const role = page.getByRole("dialog").getByRole("button", { name: /Role/ });
    await expect(role).toBeFocused();
    expect(await outlineStyle(role)).toBe("solid");
  });
});

test.describe("touch targets are at least 44 px on phones (M1 review M2)", () => {
  test("in the shell, the settings navigation and the auth pages", async ({ page, isMobile }) => {
    test.skip(!isMobile, "measured on the phone profile");
    const orgId = await signUp(page, { name: "Dotyk Vlastník", org: "Dotyk s.r.o.", email: uniqueEmail("touch") });
    await page.goto(`/app/${orgId}/settings/members`);
    await page.waitForLoadState("load");
    const controls = [
      page.getByRole("button", { name: /Přepnout organizaci/ }).filter({ visible: true }),
      page.getByRole("button", { name: /Uživatelská nabídka/ }).filter({ visible: true }),
      page.getByRole("link", { name: "Členové" }),
      page.getByRole("link", { name: "Výjimky" }).filter({ visible: true }),
      page.getByRole("button", { name: "Více" }),
      page.getByRole("button", { name: "Pozvat" }),
    ];
    for (const control of controls) {
      const box = await control.boundingBox();
      expect(box?.height, await control.evaluate((element) => element.textContent ?? "")).toBeGreaterThanOrEqual(44);
      expect(box?.width).toBeGreaterThanOrEqual(44);
    }
    await page.context().clearCookies();
    await page.goto("/sign-in");
    for (const language of ["CS", "EN"]) {
      const box = await page.getByRole("button", { name: new RegExp(`^${language}`) }).boundingBox();
      expect(box?.height).toBeGreaterThanOrEqual(44);
    }
  });
});
