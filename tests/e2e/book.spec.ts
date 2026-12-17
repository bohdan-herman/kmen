import { asDistinctClient, expect, expectAccessible, inviteAdvisor, otherVisitor, PASSWORD, signUp, test, uniqueEmail } from "./fixtures";
import { seedBook } from "./book-seed";
import { seedInsurers } from "./statement-seed";

/** Book of business and clients (roadmap M5, US-30/31/32, 04-screens §7–8) against the Worker build. */

test.beforeEach(async ({ page, baseURL }) => {
  await asDistinctClient(page, baseURL);
});

test.describe.configure({ timeout: 120_000 });

test.describe("book (US-30)", () => {
  test("filters by renewal window, saves the view, edits a premium inline", async ({ page, isMobile }) => {
    test.skip(isMobile === true, "the grid is the desktop layout; phones get cards (next test)");
    const orgId = await signUp(page, { name: "Petra Dvořáková", org: "Javor & Partneři s.r.o.", email: uniqueEmail("book") });
    await seedInsurers(orgId);
    await seedBook(orgId, 150);

    await page.goto(`/app/${orgId}/book`);
    const grid = page.getByRole("grid", { name: "Kmen" });
    await expect(grid).toBeVisible();
    await expect(page.getByText("150 smluv", { exact: true })).toBeVisible();
    // Virtualised: far fewer rows in the DOM than loaded.
    expect(await grid.getByRole("row").count()).toBeLessThan(80);
    await expectAccessible(page);

    await page.getByRole("button", { name: "Výpověď", exact: true }).click();
    await page.getByRole("menuitemradio", { name: "Výpověď ≤ 30 dní" }).click();
    await expect(page).toHaveURL(/window=30/);
    await expect(page.getByRole("button", { name: "Zrušit filtr: Výpověď ≤ 30 dní" })).toBeVisible();

    await page.getByRole("button", { name: "Uložené pohledy" }).click();
    await page.getByRole("menuitem", { name: "Uložit pohled…" }).click();
    const dialog = page.getByRole("dialog", { name: "Uložit pohled" });
    await dialog.getByLabel("Název pohledu").fill("Výpovědi do 30 dní");
    await dialog.getByRole("button", { name: "Uložit" }).click();
    await expect(page.getByText("Pohled uložen.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Uložené pohledy" })).toHaveText(/Výpovědi do 30 dní/);

    const premium = grid.getByRole("gridcell").filter({ hasText: "Kč" }).first();
    await premium.dblclick();
    const input = page.getByRole("textbox", { name: "Pojistné/rok" });
    await input.fill("5 000,50");
    await input.press("Enter");
    await expect(page.getByText("Smlouva uložena.")).toBeVisible();
    await expect(grid.getByText("5 000,50 Kč")).toBeVisible();
  });

  test("the grid fits its scroller at 768, 1280 and 1440 px (M9 re-check M11)", async ({ page, isMobile }) => {
    test.skip(isMobile === true, "the grid is the desktop layout");
    const orgId = await signUp(page, { name: "Petra Dvořáková", org: "Javor & Partneři s.r.o.", email: uniqueEmail("book-fit") });
    await seedInsurers(orgId);
    await seedBook(orgId, 30);
    await page.goto(`/app/${orgId}/book`);
    const grid = page.getByRole("grid", { name: "Kmen" });
    await expect(grid).toBeVisible();
    const scroller = grid.locator("xpath=..");
    for (const width of [768, 1280, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await expect(grid.getByRole("columnheader", { name: "Výpověď do" })).toBeVisible();
      const { scrollWidth, clientWidth } = await scroller.evaluate((element) => ({ scrollWidth: element.scrollWidth, clientWidth: element.clientWidth }));
      expect(scrollWidth, `book grid at ${width} px`).toBeLessThanOrEqual(clientWidth);
      // Below 1440 px *Odeslat do* is a second line of *Výpověď do*; from 1440 px a column of its own.
      await expect(grid.getByRole("columnheader", { name: "Odeslat do" })).toBeVisible({ visible: width >= 1440 });
      await expect(grid.getByText(/^odeslat do /).first()).toBeVisible({ visible: width < 1440 });
    }
  });

  test("phones get cards that open the policy page with its legal citation", async ({ page, isMobile }) => {
    test.skip(isMobile !== true, "phone layout");
    const orgId = await signUp(page, { name: "Petra Dvořáková", org: "Javor & Partneři s.r.o.", email: uniqueEmail("book-phone") });
    await seedInsurers(orgId);
    await seedBook(orgId, 5);
    await page.goto(`/app/${orgId}/book`);
    const card = page.getByRole("link", { name: /Testová Klientka 0000/ });
    await expect(card).toBeVisible();
    await card.click();
    await expect(page.getByText("§ 2807 OZ")).toBeVisible();
    await expect(page.getByText("Nejde o právní radu.", { exact: false })).toBeVisible();
    await expectAccessible(page);
  });

  test("creates a policy with a new client and refuses the duplicate", async ({ page, isMobile }) => {
    test.skip(isMobile === true, "one form run is enough");
    const orgId = await signUp(page, { name: "Petra Dvořáková", org: "Javor & Partneři s.r.o.", email: uniqueEmail("book-new") });
    await seedInsurers(orgId);
    const fill = async () => {
      await page.goto(`/app/${orgId}/book/new`);
      await page.getByLabel("Pojišťovna").selectOption({ index: 1 });
      await page.getByLabel("Číslo smlouvy").fill("LP-0012345");
      await page.getByLabel("Produkt").selectOption("motor_liability");
      await page.getByLabel("Počátek pojištění").fill("2024-02-26");
      await page.getByLabel("Začátek pojistného období").fill("2026-02-26");
      await page.getByLabel("Konec pojistného období").fill("2027-02-25");
      await expect(page.getByText("Výpověď do 14. 1. 2027 · odeslat do 7. 1. 2027")).toBeVisible();
      await page.getByLabel("Jméno nebo název klienta").fill("Kučerová Hana");
      await page.getByLabel("Pojistné za rok (Kč)").fill("4 812");
      await page.getByLabel("Poradce").selectOption({ index: 0 });
      await page.getByRole("button", { name: "Uložit smlouvu" }).click();
    };
    await fill();
    await expect(page).toHaveURL(/\/book\/[0-9a-f-]{36}$/);
    await expect(page.getByRole("heading", { name: "LP-0012345" })).toBeVisible();
    await fill();
    await expect(page.getByRole("main").getByRole("alert")).toContainText("už v kmeni je");
    await expect(page.getByRole("link", { name: "Otevřít ji" })).toBeVisible();
  });
});

test.describe("isolation in the UI (US-02 demo step 1:35)", () => {
  test("an advisor gets 404 for a colleague's policy and sees only own clients", async ({ page, browser, baseURL, isMobile }) => {
    test.skip(isMobile === true, "one run is enough");
    const orgId = await signUp(page, { name: "Petra Dvořáková", org: "Javor & Partneři s.r.o.", email: uniqueEmail("iso-owner") });
    await seedInsurers(orgId);
    const url = await inviteAdvisor(page, orgId, "Tomáš Krejčí");
    // The house book's policies are not Tomáš's.
    const { policyIds } = await seedBook(orgId, 3);

    const advisor = await otherVisitor(browser, page, baseURL);
    await advisor.goto(url);
    await advisor.getByRole("link", { name: "Vytvořit účet" }).click();
    await advisor.getByLabel("Jméno a příjmení").fill("Tomáš Krejčí");
    await advisor.getByLabel("E-mail").fill(uniqueEmail("tomas"));
    await advisor.getByLabel("Heslo", { exact: true }).fill(PASSWORD);
    await advisor.getByRole("button", { name: "Vytvořit účet" }).click();
    await advisor.getByRole("button", { name: "Přijmout pozvánku" }).click({ timeout: 30_000 });
    await expect(advisor).toHaveURL(new RegExp(`/app/${orgId}$`));

    const houseOnly = policyIds.filter((_, index) => index % 2 === 0);
    const response = await advisor.goto(`/app/${orgId}/book/${houseOnly[0] ?? ""}`);
    expect(response?.status()).toBe(404);
    // Inside the shell, with the object's sentence and the way back (M9 review m15).
    await expect(advisor.getByRole("heading", { name: "Smlouva nenalezena." })).toBeVisible();
    await expect(advisor.getByRole("link", { name: "Zpět do kmene" })).toHaveAttribute("href", `/app/${orgId}/book`);
    // seedBook deals clients to the house and Tomáš in turn: of three, only 0001 is his.
    await advisor.goto(`/app/${orgId}/clients?q=Testov%C3%A1`);
    const rows = advisor.getByRole("table").getByRole("rowgroup").nth(1).getByRole("row");
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText("Testová Klientka 0001");
    await expect(rows.first()).toContainText("Tomáš Krejčí");
  });
});

test.describe("insurers (Settings)", () => {
  test("adds an insurer from the overview and refuses a duplicate code", async ({ page, isMobile }) => {
    test.skip(isMobile === true, "one run is enough");
    const orgId = await signUp(page, { name: "Petra Dvořáková", org: "Javor & Partneři s.r.o.", email: uniqueEmail("insurers") });
    await page.getByRole("link", { name: "Přidat pojišťovnu" }).click();
    const dialog = page.getByRole("dialog", { name: "Přidat pojišťovnu" });
    await dialog.getByLabel("Název").fill("Lipová pojišťovna a.s.");
    await dialog.getByLabel("Kód").fill("lip");
    await dialog.getByRole("button", { name: "Uložit" }).click();
    await expect(page.getByText("Pojišťovna uložena.")).toBeVisible();
    await expect(page.getByRole("cell", { name: "LIP", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Přidat pojišťovnu" }).click();
    await dialog.getByLabel("Název").fill("Jiná");
    await dialog.getByLabel("Kód").fill("LIP");
    await dialog.getByRole("button", { name: "Uložit" }).click();
    await expect(dialog.getByText("Tento kód už má jiná pojišťovna.")).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/app/${orgId}/settings/insurers`));
  });
});
