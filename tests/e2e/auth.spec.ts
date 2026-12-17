import { asDistinctClient, expect, expectAccessible, PASSWORD, signUp, test, uniqueEmail } from "./fixtures";

test.beforeEach(async ({ page, baseURL }) => {
  await asDistinctClient(page, baseURL);
});

test.describe("sign-up (US-01) with Cloudflare's real Turnstile widget", () => {
  // The only journey that loads the real widget: it proves the CSP lets it run.
  test.use({ realTurnstile: true });

  test("creates the account and an empty brokerage owned by the user", async ({ page, problems }) => {
    const orgId = await signUp(page, { name: "Petra Dvořáková", org: "Javor & Partneři s.r.o.", email: uniqueEmail("petra") });
    expect(orgId).toMatch(/^[0-9a-f-]{36}$/);
    await expect(page.getByRole("heading", { level: 1, name: "Vítejte v Kmeni." })).toBeVisible();
    await expect(page.getByText("Javor & Partneři s.r.o.").filter({ visible: true }).first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Načíst ukázkovou kancelář" })).toBeEnabled();
    await expect(page.getByText("Ukázka se vytvoří jako samostatná organizace a za 7 dní se smaže.")).toBeVisible();
    await expectAccessible(page);
    expect(problems).toEqual([]);
  });
});

test.describe("sign-up (US-01)", () => {
  test("explains invalid input next to each field and keeps what was typed", async ({ page }) => {
    await page.goto("/sign-up");
    await page.getByLabel("E-mail").fill("petra@");
    await page.getByLabel("Heslo", { exact: true }).fill("krátké");
    await page.getByRole("button", { name: "Vytvořit účet" }).click();
    await expect(page.getByText("Zadejte jméno, jak ho uvidí kolegové.")).toBeVisible();
    await expect(page.getByText("Zadejte e-mail ve tvaru jmeno@domena.cz.")).toBeVisible();
    await expect(page.getByText("Heslo musí mít aspoň 12 znaků, chybí ještě 6.")).toBeVisible();
    await expect(page.getByLabel("Jméno a příjmení")).toBeFocused();
    await expect(page.getByLabel("E-mail")).toHaveValue("petra@");
    await page.getByLabel("Heslo", { exact: true }).fill("Password1234");
    await page.getByLabel("Heslo", { exact: true }).blur();
    await expect(page.getByText("Toto heslo se objevilo v únicích dat. Zvolte jiné.")).toBeVisible();
  });

  test("answers a second sign-up with the same e-mail neutrally", async ({ page, context }) => {
    const email = uniqueEmail("dup");
    await signUp(page, { name: "First", org: "Kancelář Jedna", email });
    await context.clearCookies();
    await page.goto("/sign-up");
    await page.getByLabel("Jméno a příjmení").fill("Second");
    await page.getByLabel("Název organizace").fill("Kancelář Dvě");
    await page.getByLabel("E-mail").fill(email);
    await page.getByLabel("Heslo", { exact: true }).fill("úplně jiné heslo 42");
    await page.getByRole("button", { name: "Vytvořit účet" }).click();
    await expect(page.getByText("Pokud účet s tímto e-mailem existuje, přihlaste se.")).toBeVisible();
  });

  test("passes axe", async ({ page }) => {
    await page.goto("/sign-up");
    await expectAccessible(page);
  });
});

test.describe("sign-in and sign-out", () => {
  test("refuses wrong credentials without saying which, keeps the e-mail and clears the password", async ({ page, context }) => {
    const email = uniqueEmail("wrong");
    await signUp(page, { name: "Tomáš Krejčí", org: "Kancelář T", email });
    await context.clearCookies();
    await page.goto("/sign-in");
    await page.getByLabel("E-mail").fill(email);
    await page.getByLabel("Heslo", { exact: true }).fill("nesprávné heslo 1");
    await page.getByRole("button", { name: "Přihlásit se" }).click();
    await expect(page.getByText("E-mail nebo heslo nesouhlasí.")).toBeVisible();
    await expect(page.getByLabel("E-mail")).toHaveValue(email);
    await expect(page.getByLabel("Heslo", { exact: true })).toHaveValue("");
    await expect(page.getByLabel("Heslo", { exact: true })).toBeFocused();
  });

  test("signs in back to the page that asked for it, and signs out server-side", async ({ page, context }) => {
    const email = uniqueEmail("back");
    const orgId = await signUp(page, { name: "Lenka Marková", org: "Kancelář L", email });
    await context.clearCookies();
    await page.goto(`/app/${orgId}/settings/profile`);
    await expect(page).toHaveURL(/\/sign-in\?next=/);
    await page.getByLabel("E-mail").fill(email);
    await page.getByLabel("Heslo", { exact: true }).fill(PASSWORD);
    await page.getByRole("button", { name: "Přihlásit se" }).click();
    await expect(page).toHaveURL(new RegExp(`/app/${orgId}/settings/profile$`));
    await page.waitForLoadState("load");
    const cookie = (await context.cookies()).find((c) => c.name.endsWith("session_token"));
    expect(cookie).toMatchObject({ httpOnly: true, sameSite: "Lax" });

    await page.getByRole("button", { name: /Uživatelská nabídka/ }).filter({ visible: true }).click();
    await page.getByRole("menuitem", { name: "Odhlásit se" }).click();
    await expect(page).toHaveURL(/\/sign-in$/);
    // The old cookie no longer opens anything: the session row is gone.
    await context.addCookies([cookie ?? { name: "x", value: "y", url: "http://localhost:3000" }]);
    await page.goto(`/app/${orgId}`);
    await expect(page).toHaveURL(/\/sign-in\?next=/);
  });

  test("counts down after too many attempts from one client", async ({ page }) => {
    // A fresh address: the per-account limit (10 per 10 min, kept in the database) must not
    // carry attempts over from an earlier run or the other project.
    const email = uniqueEmail("nobody");
    await page.goto("/sign-in");
    for (let attempt = 0; attempt < 4; attempt += 1) {
      await page.getByLabel("E-mail").fill(email);
      await page.getByLabel("Heslo", { exact: true }).fill("nesprávné heslo 1");
      await page.getByRole("button", { name: "Přihlásit se" }).click();
      await expect(page.getByRole("button", { name: "Přihlásit se" })).not.toHaveAttribute("aria-busy", "true");
    }
    await expect(page.getByText(/Příliš mnoho pokusů\. Zkuste to znovu za \d+ s\./)).toBeVisible();
    await expect(page.getByRole("button", { name: "Přihlásit se" })).toBeDisabled();
  });

  test("never redirects off-site after sign-in", async ({ page, context, baseURL }) => {
    const email = uniqueEmail("redirect");
    await signUp(page, { name: "Jana Horáková", org: "Kancelář J", email });
    await context.clearCookies();
    await page.goto("/sign-in?next=https://evil.example/");
    await page.getByLabel("E-mail").fill(email);
    await page.getByLabel("Heslo", { exact: true }).fill(PASSWORD);
    await page.getByRole("button", { name: "Přihlásit se" }).click();
    await page.waitForURL(/\/app\/[0-9a-f-]{36}$/);
    expect(page.url().startsWith(`${baseURL ?? ""}/app/`)).toBe(true);
  });

  test("keeps a signed-in visitor on this origin for a next path with a tab or newline (SEC-03)", async ({ page, baseURL }) => {
    await signUp(page, { name: "Jana Horáková", org: "Kancelář T", email: uniqueEmail("tab") });
    for (const next of ["%2F%09%2Fexample.org", "%2F%0A%2Fexample.org"]) {
      await page.goto(`/sign-in?next=${next}`);
      await page.waitForURL(/\/app/);
      expect(new URL(page.url()).origin).toBe(new URL(baseURL ?? "").origin);
    }
  });

  test("never lets a form submit before hydration, and never by GET (no credentials in URLs)", async ({ browser, baseURL }) => {
    const context = await browser.newContext({ baseURL, javaScriptEnabled: false });
    const page = await context.newPage();
    for (const [path, button] of [
      ["/sign-in", "Přihlásit se"],
      ["/sign-up", "Vytvořit účet"],
    ] as const) {
      await page.goto(path);
      await expect(page.locator("form").filter({ has: page.getByRole("button", { name: button }) })).toHaveAttribute("method", "post");
      await expect(page.getByRole("button", { name: button })).toBeDisabled();
    }
    await context.close();
  });

  test("passes axe, in Czech and English", async ({ page, context, baseURL }) => {
    await page.goto("/sign-in");
    await expectAccessible(page);
    await context.addCookies([{ name: "kmen-locale", value: "en", url: baseURL ?? "" }]);
    await page.goto("/sign-in");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Commission statements from 11 insurers, matched in an afternoon.");
    await expectAccessible(page);
  });
});
