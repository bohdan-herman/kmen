import type { Page } from "@playwright/test";

import { addMonths } from "../../src/features/demo/seed/brokerage.ts";
import { DEMO_ANCHOR, demo, importDemoMonth, seedDemoBook } from "./demo-brokerage";
import { asDistinctClient, expect, expectAccessible, signUp, test, uniqueEmail } from "./fixtures";

/**
 * The exceptions inbox (roadmap M4, US-21…25) on the demo brokerage: the
 * demo script's steps 0:35–1:10 with the manifest's counters
 * 247 → 107 (rule) → 70 (claim list) → 68 (two keyboard resolutions).
 * The previous month is imported first so October's lines that Přístav
 * sends again are recognised as duplicates.
 */

test.beforeEach(async ({ page, baseURL }) => {
  await asDistinctClient(page, baseURL);
});

// Seeding 7,000 policies and importing 22 statements: far beyond the default 30 s.
test.describe.configure({ timeout: 600_000 });

const DATA = demo();

async function brokerage(page: Page, withHistory: boolean): Promise<string> {
  const orgId = await signUp(page, { name: "Petra Dvořáková", org: "Javor & Partneři s.r.o.", email: uniqueEmail("inbox") });
  await seedDemoBook(orgId, DATA.book);
  if (withHistory) {
    await importDemoMonth(page, orgId, DATA, addMonths(DEMO_ANCHOR, -1));
  }
  await importDemoMonth(page, orgId, DATA, DEMO_ANCHOR);
  return orgId;
}

const openCount = (page: Page) => page.getByTestId("open-count");
const group = (page: Page, title: RegExp) => page.getByTestId("inbox-group").filter({ has: page.getByText(title) });

test("demo script: rule, claim list and keyboard triage take the inbox from 247 to 68", async ({ page, problems, isMobile }) => {
  test.skip(isMobile, "keyboard triage is the desktop journey; the phone journey is below");
  const orgId = await brokerage(page, true);
  await page.goto(`/app/${orgId}/exceptions?period=${DEMO_ANCHOR}`);
  await expect(openCount(page)).toHaveText("247");
  await expect(page.getByTestId("inbox-group")).toHaveCount(7);
  await expectAccessible(page);

  // 0:35–0:45 — Lipová's number format: one rule clears 140 lines.
  const lipova = group(page, /Lipová pojišťovna, a\.s\. — změnil se formát čísla smlouvy/);
  await expect(lipova.getByTestId("group-count")).toHaveText("140");
  await expect(lipova.getByText(/odstranit předponu „LP-“ → spáruje všech 140/)).toBeVisible();
  await lipova.getByRole("button", { name: /Vytvořit pravidlo/ }).click();
  const ruleDialog = page.getByRole("alertdialog");
  await expect(ruleDialog).toContainText("Pravidlo by spárovalo 140 z 140 řádků.");
  await expectAccessible(page);
  await ruleDialog.getByRole("button", { name: "Vytvořit pravidlo" }).click();
  await expect(page.getByText("Hotovo: pravidlo vytvořeno, 140 řádků se přepáruje.")).toBeVisible();
  await expect(openCount(page)).toHaveText("107", { timeout: 60_000 });
  await expect(page.getByTestId("inbox-group")).toHaveCount(6, { timeout: 60_000 });

  // 0:55 — all 37 missing payments to the claim list, then the CSV per insurer.
  const missing = group(page, /^Chybějící platby$/);
  await expect(missing.getByTestId("group-count")).toHaveText("37");
  await missing.getByTestId("inbox-row").first().click();
  // The group shows its first 9 rows; load the rest, then Shift+X selects the whole group.
  await missing.getByRole("gridcell", { name: /Zobrazit všech 37/ }).click();
  await expect(missing.getByTestId("inbox-row")).toHaveCount(37);
  await page.keyboard.press("Shift+X");
  await expect(page.getByTestId("bulk-bar")).toContainText("37 vybraných");
  await page.keyboard.press("c");
  await expect(openCount(page)).toHaveText("70");
  await expect(page.getByText(/^37 výjimek přidáno do reklamace\.$/)).toBeVisible();
  await page.reload();
  await expect(openCount(page)).toHaveText("70");
  await page.getByRole("button", { name: "Exportovat reklamaci (CSV)" }).click();
  const claimLink = page.getByRole("menuitem").first();
  const href = (await claimLink.getAttribute("href")) ?? "";
  expect(href).toMatch(new RegExp(`^/api/exports/claims\\?orgId=${orgId}&insurerId=[0-9a-f-]{36}&period=${DEMO_ANCHOR}$`));
  const csv = await page.request.get(href);
  expect(csv.status()).toBe(200);
  expect(csv.headers()["content-type"]).toBe("text/csv; charset=utf-8");
  expect(csv.headers()["content-disposition"]).toMatch(/^attachment; filename="reklamace-[a-z]{3}-2026-11\.csv"/);
  expect(csv.headers()["cache-control"]).toBe("private, no-store");
  expect((await csv.text()).startsWith("﻿\"Pojišťovna\";")).toBe(true);
  await page.keyboard.press("Escape");

  // 1:10 — keyboard triage: two amount mismatches to the claim list with `c`.
  const mismatches = group(page, /^Rozdíl v částce$/);
  await mismatches.getByTestId("inbox-row").first().click();
  await expect(page.getByTestId("exception-detail")).toContainText("Částka nesedí");
  await page.keyboard.press("c");
  await expect(openCount(page)).toHaveText("69");
  await page.keyboard.press("c");
  await expect(openCount(page)).toHaveText("68");
  await expect(page.getByRole("button", { name: "Zpět", exact: true })).toBeVisible();
  await expect(page.getByTestId("inbox-group")).toHaveCount(5);
  await expectAccessible(page);
  expect(problems).toEqual([]);
});

test("phone: the list opens an exception full-screen and goes back", async ({ page, problems, isMobile }) => {
  test.skip(!isMobile, "the phone layout");
  const orgId = await brokerage(page, false);
  await page.goto(`/app/${orgId}/exceptions?period=${DEMO_ANCHOR}`);
  await expect(openCount(page)).not.toHaveText("0");
  await expectAccessible(page);
  // M9 review M10: a compact header — one Filtry button, search behind an icon.
  await expect(page.getByRole("button", { name: /^Filtry/ })).toBeVisible();
  await expect(page.getByRole("searchbox")).toBeHidden();
  await page.getByTestId("inbox-row").first().click();
  const detail = page.getByTestId("exception-detail");
  await expect(detail).toBeVisible();
  await expect(detail.getByRole("heading", { level: 2 })).toBeVisible();
  // The detail replaces the list and toolbar; its decisions sit above the tab bar, inside the viewport.
  await expect(page.getByTestId("inbox-summary")).toBeHidden();
  const viewport = page.viewportSize();
  const decisions = await detail.getByTestId("decision-row").boundingBox();
  expect(decisions).not.toBeNull();
  expect((decisions?.y ?? 0) + (decisions?.height ?? 0)).toBeLessThanOrEqual(viewport?.height ?? 0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport?.width ?? 0);
  // Read down to the payment history: the decisions stay in view (M9 re-check R3).
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const scrolled = await detail.getByTestId("decision-row").boundingBox();
  expect(scrolled?.y ?? -1).toBeGreaterThanOrEqual(0);
  expect((scrolled?.y ?? 0) + (scrolled?.height ?? 0)).toBeLessThanOrEqual(viewport?.height ?? 0);
  await expectAccessible(page);
  await detail.getByRole("button", { name: "Zpět na seznam" }).click();
  await expect(page.getByTestId("inbox-row").first()).toBeVisible();
  expect(problems).toEqual([]);
});

test("a brokerage without imports gets the first-run state", async ({ page, problems, isMobile }) => {
  test.skip(isMobile, "covered on desktop");
  const orgId = await signUp(page, { name: "Petra Dvořáková", org: "Javor & Partneři s.r.o.", email: uniqueEmail("inbox-empty") });
  await page.goto(`/app/${orgId}/exceptions`);
  await expect(page.getByRole("heading", { name: "Zatím žádné výjimky" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Importovat výpisy" })).toHaveAttribute("href", `/app/${orgId}/statements/import`);
  await expectAccessible(page);
  expect(problems).toEqual([]);
});
