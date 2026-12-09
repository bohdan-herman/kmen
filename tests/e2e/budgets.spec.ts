import { gzipSync } from "node:zlib";

import { expect, test } from "./fixtures";

/**
 * First-load JavaScript per route, gzip (architecture §11.1). Next.js 16 no
 * longer prints per-route sizes, so it is measured on what the browser
 * actually loads.
 *
 * The landing and the entry pages share a hard ceiling of 160 KiB: the framework floor
 * of Next.js 16.5 + React 19.3 (≈ 133 KiB, docs/perf/baseline.md) plus at most
 * 27 KiB of our own code.
 */
const CEILINGS_KIB: Record<string, number> = {
  "/": 160,
  "/sign-in": 160,
  "/sign-up": 160,
  "/reset-password": 160,
};

for (const [route, ceiling] of Object.entries(CEILINGS_KIB)) {
  test(`first-load JS of ${route} stays within ${ceiling} KiB gzip`, async ({ page, isMobile }) => {
    test.skip(isMobile, "measured once, on the desktop profile");
    const scripts: Promise<number>[] = [];
    page.on("response", (response) => {
      if (response.request().resourceType() === "script") {
        scripts.push(response.body().then((body) => gzipSync(body, { level: 9 }).length));
      }
    });
    await page.goto(route);
    await page.waitForLoadState("networkidle");
    const total = (await Promise.all(scripts)).reduce((sum, size) => sum + size, 0);
    test.info().annotations.push({ type: "first-load-js", description: `${(total / 1024).toFixed(1)} KiB gzip` });
    expect(total).toBeLessThanOrEqual(ceiling * 1024);
  });
}
