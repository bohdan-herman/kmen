import path from "node:path";

import type { Page } from "@playwright/test";

import { asDistinctClient, expect, expectAccessible, openSection, signUp, test, uniqueEmail } from "./fixtures";
import { seedInsurers } from "./statement-seed";

/**
 * Statement library and import (roadmap M2, US-10/11/12) against the Worker
 * build. Fixtures come from `npm run seed:fixtures` (tests/fixtures/generated).
 */

const FIXTURES = path.resolve("tests/fixtures/generated");
const STATEMENTS = [
  "Lipova_2026-11.xlsx",
  "Vltavin_11_2026.csv",
  "Rosnicka_2026-11.csv",
  "Horal_listopad.xlsx",
  "brazda-commission-2026-11.csv",
  "Jiskra 2026-11.xlsx",
  "Mlynska_11-2026.csv",
  "Skalni_provize_11-2026.xlsx",
  "lednacek_202611.txt",
  "SedmikraskaLife_2026_11.xlsx",
  "Pristav-listopad.csv",
];

test.beforeEach(async ({ page, baseURL }) => {
  await asDistinctClient(page, baseURL);
});

// Sign-up, seeding and 5,712 rows through the ingest API: longer than the default 30 s.
test.describe.configure({ timeout: 120_000 });

async function brokerage(page: Page, withInsurers = true): Promise<string> {
  const orgId = await signUp(page, { name: "Petra Dvořáková", org: "Javor & Partneři s.r.o.", email: uniqueEmail("import") });
  if (withInsurers) {
    await seedInsurers(orgId);
  }
  return orgId;
}

/** The picker that is on screen: phones get the button only, desktops the drop zone's button. */
async function pick(page: Page, files: string[]): Promise<void> {
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Vybrat soubory" }).filter({ visible: true }).first().click();
  await (await chooser).setFiles(files);
}

const statementPaths = () => STATEMENTS.map((name) => path.join(FIXTURES, "statements", name));

test.describe("statement library (US-10)", () => {
  test("tells a brokerage without insurers what comes first", async ({ page, problems }) => {
    const orgId = await brokerage(page, false);
    await openSection(page, "Výpisy");
    await expect(page).toHaveURL(new RegExp(`/app/${orgId}/statements$`));
    await expect(page.getByRole("heading", { name: "Nejdřív přidejte pojišťovny, se kterými spolupracujete." })).toBeVisible();
    // M9 review M14: both ways forward, no interim copy.
    await expect(page.getByRole("link", { name: "Přidat pojišťovnu" })).toHaveAttribute("href", `/app/${orgId}/settings/insurers?new=1`);
    await expect(page.getByRole("button", { name: "Načíst ukázkovou kancelář" })).toBeEnabled();
    await expect(page.getByText(/zatím není k dispozici/)).toHaveCount(0);
    await expectAccessible(page);
    expect(problems).toEqual([]);
  });
});

test.describe("statement import (US-11)", () => {
  test("imports the month's 11 statements, then the library shows them and serves the originals as attachments", async ({ page, problems }) => {
    const orgId = await brokerage(page);
    await page.goto(`/app/${orgId}/statements/import?month=2026-11`);
    await expect(page.getByRole("heading", { name: /^Importovat výpisy · listopad\s2026$/ })).toBeVisible();
    await expectAccessible(page);
    // After hydration only our button shows, never the browser's own file control (M9 review M1).
    await expect(page.getByRole("button", { name: "Vybrat soubory" }).filter({ visible: true }).first()).toBeEnabled();
    const fileInputs = page.locator("input[type=file]");
    expect(await fileInputs.count()).toBeGreaterThan(0);
    for (const input of await fileInputs.all()) {
      await expect(input).toBeHidden();
    }

    await pick(page, statementPaths());
    const files = page.getByRole("list").filter({ has: page.locator("[data-file-id]") });
    await expect(files.getByText("bez chyb")).toHaveCount(11, { timeout: 30_000 });
    await expect(page.getByText(/^Celkem 5\s712 řádků · /)).toBeVisible();
    await expect(page.getByRole("heading", { name: /^Náhled: Lipova_2026-11\.xlsx$/ })).toBeVisible();
    await expectAccessible(page);

    await page.getByRole("button", { name: "Importovat 11 výpisů" }).click();
    // Upload, then the matching jobs run on the local queue (ADR 0011); the brokerage has no book yet, so nothing matches.
    await expect(page.getByRole("heading", { name: /^5\s712 řádků · [\d,]+\s?%\s?spárováno · [\d\s]+ výjim\S* v \d+ skupin/ })).toBeVisible({ timeout: 120_000 });
    await expect(files.getByText(/^Hotovo · [\d,]+\s?%\s?spárováno · /)).toHaveCount(11);
    await expect(page.getByRole("table", { name: "Výsledek párování po souborech" }).getByRole("row")).toHaveCount(12);
    await expectAccessible(page);

    await expect(page.getByRole("link", { name: "Otevřít výpisy" })).toHaveAttribute("href", `/app/${orgId}/statements?month=2026-11`);
    // The summary's next step is the inbox (04 §4, M9 review M3); the spent Importovat button is gone.
    await expect(page.getByRole("link", { name: "Otevřít výjimky" })).toHaveAttribute("href", `/app/${orgId}/exceptions?period=2026-11`);
    await expect(page.getByRole("button", { name: /^Importovat/ })).toHaveCount(0);

    // The import summary and a line's explanation (04-screens §5, US-20).
    await page.getByRole("table", { name: "Výsledek párování po souborech" }).getByRole("link", { name: /Lipova_2026-11\.xlsx/ }).click();
    await expect(page.getByRole("heading", { name: /^Lipová pojišťovna, a\.s\. · listopad\s2026$/ })).toBeVisible();
    await expect(page.getByText(/^1\s412 řádků · [\d,]+\s?%\s?spárováno · /)).toBeVisible();
    const linesTable = page.getByRole("table", { name: "Řádky výpisu" });
    await expect(linesTable.getByRole("row")).toHaveCount(101);
    await linesTable.getByRole("link").first().click();
    await expect(page.getByRole("heading", { name: "Proč je tu tato výjimka" })).toBeVisible();
    await expect(page.getByText(/^Číslo „.+“ \(klíč .+\) v kmeni není\.$/)).toBeVisible();
    await expectAccessible(page);

    await page.getByRole("link", { name: "Zpět na výpisy" }).click();
    await expect(page).toHaveURL(new RegExp(`/app/${orgId}/statements\\?month=2026-11$`));
    const viewport = page.viewportSize();
    if (viewport !== null && viewport.width >= 768) {
      const cell = page.getByRole("button", { name: /^Lipová pojišťovna, a\.s\., listopad\s2026: přijato a spárováno$/ });
      await cell.click();
      const download = page.getByRole("dialog").getByRole("link", { name: "Stáhnout originál" });
      const href = (await download.getAttribute("href")) ?? "";
      expect(href).toMatch(new RegExp(`^/api/files/[0-9a-f-]{36}\\?orgId=${orgId}$`));
      const response = await page.request.get(href);
      expect(response.status()).toBe(200);
      expect(response.headers()["content-disposition"]).toMatch(/^attachment; filename="Lipova_2026-11\.xlsx"/);
      expect(response.headers()["x-content-type-options"]).toBe("nosniff");
      expect(response.headers()["cache-control"]).toBe("private, no-store");
    } else {
      await expect(page.getByText(/Lipova_2026-11\.xlsx · 1\s412 řádků/)).toBeVisible();
    }
    await expectAccessible(page);
    expect(problems).toEqual([]);
  });

  test("refuses files that are not statements, says why, and imports nothing", async ({ page, problems }) => {
    const orgId = await brokerage(page);
    await page.goto(`/app/${orgId}/statements/import?month=2026-11`);
    await pick(page, ["statement.pdf", "legacy.xls", "empty.csv", "zip-bomb.xlsx"].map((name) => path.join(FIXTURES, "edge", name)));
    await expect(page.getByText("Soubor není XLSX ani CSV.")).toHaveCount(2);
    await expect(page.getByText("Soubor je prázdný.")).toBeVisible();
    await expect(page.getByText("Soubor se po rozbalení nevejde do 150 MB; vypadá podezřele.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Importovat", exact: true })).toBeDisabled();
    await expectAccessible(page);
    expect(problems).toEqual([]);
  });

  test("shows the rows a file will skip, with the reason, before anything is uploaded", async ({ page, problems }) => {
    const orgId = await brokerage(page);
    const requests: string[] = [];
    page.on("request", (request) => requests.push(new URL(request.url()).pathname));
    await page.goto(`/app/${orgId}/statements/import?month=2026-11`);
    await pick(page, [path.join(FIXTURES, "edge", "Rosnicka_chyby.csv")]);
    await expect(page.getByText(/2 řádky s chybou \(budou přeskočeny\)/)).toBeVisible();
    await expect(page.getByText(/^řádek 7 — /)).toBeVisible();
    // The switch's input is visually hidden inside its label; people click the label.
    await page.getByText("Jen chyby", { exact: true }).click();
    await expect(page.getByRole("switch", { name: "Jen chyby" })).toBeChecked();
    await expect(page.getByRole("table").last().getByRole("row")).toHaveCount(3);
    expect(requests.filter((pathname) => pathname.startsWith("/api/"))).toEqual([]);
    expect(problems).toEqual([]);
  });
});

test.describe("column mapper (US-12)", () => {
  test("maps an unseen layout, saves it as a template and reads the file with it", async ({ page, problems }) => {
    const orgId = await brokerage(page);
    await page.goto(`/app/${orgId}/statements/import?month=2026-11`);
    await pick(page, [path.join(FIXTURES, "edge", "UNSEEN_LAYOUT.xlsx")]);
    await expect(page.getByText("Neznámý formát.")).toBeVisible();
    await page.getByRole("button", { name: "Namapovat sloupce" }).click();
    const dialog = page.getByRole("dialog", { name: "Namapovat sloupce — UNSEEN_LAYOUT.xlsx" });
    await expect(dialog).toBeVisible();
    await expectAccessible(page);

    const choose = async (name: RegExp, option: string) => {
      await dialog.getByRole("button", { name }).click();
      // The previous list may still be animating out: pick from the one that just opened.
      const listbox = page.getByRole("listbox").last();
      await listbox.getByRole("option", { name: option, exact: true }).click();
      await expect(listbox).toBeHidden();
    };
    await choose(/Pojišťovna/, "ROS Rosnička pojišťovna, a.s.");
    await choose(/Sloupec Ident\./, "Číslo smlouvy");
    await choose(/Sloupec Suma/, "Částka");
    await choose(/Sloupec Osoba/, "Pojistník");
    await expect(dialog.getByText(/^Náhled: \d+ řád/)).toBeVisible();
    await dialog.getByLabel("Název šablony").fill("Rosnička nový formát");
    await dialog.getByRole("button", { name: "Uložit šablonu" }).click();

    await expect(dialog).toBeHidden();
    await expect(page.getByText(/· bez chyb$|řádk.* s chybou/)).toBeVisible();
    await expect(page.getByText(/šablona „Rosnička nový formát“ v\. 1/)).toBeVisible();
    expect(problems).toEqual([]);
  });
});

/**
 * Architecture §11.1: the target is 3.0 s and gates every local run; the
 * shared GitHub runner is gated at a 4.5 s ceiling, because the same build
 * measured 3.0–3.8 s there from one run to the next. The time is printed on
 * every run so the CI log always carries the real number.
 */
const PARSE_TARGET_MS = 3_000;
const PARSE_CI_CEILING_MS = 4_500;
const PARSE_GATE_MS = process.env.CI === "true" ? PARSE_CI_CEILING_MS : PARSE_TARGET_MS;

test.describe("parse budget (architecture §11.1)", () => {
  test("reads ≈ 50,000 rows in the worker within the budget without a long task on the main thread", async ({ page, problems }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "measured on the desktop profile");
    const orgId = await brokerage(page);
    await page.addInitScript(() => {
      const long: number[] = [];
      (window as unknown as { __longTasks: number[] }).__longTasks = long;
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) long.push(entry.duration);
      }).observe({ type: "longtask", buffered: true });
    });
    await page.goto(`/app/${orgId}/statements/import?month=2026-11`);
    await page.waitForLoadState("networkidle");
    await page.evaluate(() => {
      (window as unknown as { __longTasks: number[] }).__longTasks.length = 0;
    });

    const started = Date.now();
    await pick(page, STATEMENTS.map((name) => path.join(FIXTURES, "bench", name)));
    // Polled every 20 ms: a locator assertion backs off to 500 ms between checks, which
    // would add up to half a second of waiting for the check to the measured time.
    await expect.poll(() => page.getByText("bez chyb").count(), { intervals: [20], timeout: 30_000 }).toBe(11);
    const elapsed = Date.now() - started;
    const verdict = elapsed <= PARSE_TARGET_MS ? "within the 3.0 s target" : `over the 3.0 s target, gate ${PARSE_GATE_MS} ms`;
    const line = `11 files, 50,036 rows: ${elapsed} ms (${verdict})`;
    testInfo.annotations.push({ type: "parse-ms", description: line });
    console.log(`parse-ms ${line}`);

    expect(elapsed).toBeLessThanOrEqual(PARSE_GATE_MS);
    const longTasks = await page.evaluate(() => (window as unknown as { __longTasks: number[] }).__longTasks);
    expect(longTasks.filter((duration) => duration > 50)).toEqual([]);
    await expect(page.getByText(/^Celkem 50\s036 řádků · /)).toBeVisible();
    expect(problems).toEqual([]);
  });
});
