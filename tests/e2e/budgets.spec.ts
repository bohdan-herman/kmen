import { gzipSync } from "node:zlib";

import type { Page } from "@playwright/test";

import { asDistinctClient, expect, signUp, test, uniqueEmail } from "./fixtures";

/**
 * First-load JavaScript per route, gzip (architecture §11.1). Next.js 16 no
 * longer prints per-route sizes, so it is measured on what the browser
 * actually loads.
 *
 * The landing and the entry pages share a hard ceiling of 160 KiB: the framework floor
 * of Next.js 16.5 + React 19.3 (≈ 133 KiB, docs/perf/baseline.md) plus at most
 * 27 KiB of our own code. `/app/new` is measured signed in; the others signed out.
 */
const CEILINGS_KIB: Record<string, number> = {
  "/": 160,
  "/sign-in": 160,
  "/sign-up": 160,
  "/reset-password": 160,
  "/invite": 160,
};

/** Gzip size of every script the page loads until the network is idle. */
async function firstLoadJs(page: Page, route: string): Promise<number> {
  const scripts: Promise<number>[] = [];
  page.on("response", (response) => {
    if (response.request().resourceType() === "script") {
      scripts.push(response.body().then((body) => gzipSync(body, { level: 9 }).length));
    }
  });
  await page.goto(route);
  await page.waitForLoadState("networkidle");
  const total = (await Promise.all(scripts)).reduce((sum, size) => sum + size, 0);
  test.info().annotations.push({ type: "first-load-js", description: `${route}: ${(total / 1024).toFixed(1)} KiB gzip` });
  return total;
}

for (const [route, ceiling] of Object.entries(CEILINGS_KIB)) {
  test(`first-load JS of ${route} stays within ${ceiling} KiB gzip`, async ({ page, isMobile }) => {
    test.skip(isMobile, "measured once, on the desktop profile");
    expect(await firstLoadJs(page, route)).toBeLessThanOrEqual(ceiling * 1024);
  });
}

test("first-load JS of /app/new stays within 160 KiB gzip", async ({ page, baseURL, isMobile }) => {
  test.skip(isMobile, "measured once, on the desktop profile");
  await asDistinctClient(page, baseURL);
  await signUp(page, { name: "Petra Dvořáková", org: "Javor & Partneři s.r.o.", email: uniqueEmail("budget") });
  // A fresh page: only what /app/new itself loads counts.
  const fresh = await page.context().newPage();
  expect(await firstLoadJs(fresh, "/app/new")).toBeLessThanOrEqual(160 * 1024);
});
