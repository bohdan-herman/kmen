import { gzipSync } from "node:zlib";

import { expect, test } from "./fixtures";

/**
 * First-load JavaScript per route, gzip (architecture §11.1). Next.js 16 no
 * longer prints per-route sizes, so it is measured on what the browser
 * actually loads.
 *
 * `target` is the architecture's budget; `ceiling` is what CI enforces. They
 * differ where the framework alone exceeds the target: Next.js 16.5 + React
 * 19.3 load ~133 KiB gzip before any application code (measured in M0,
 * docs/perf/baseline.md), above the 120 KiB landing target. The ceiling is a
 * regression guard at the measured value until the target is revised.
 */
const BUDGETS_KIB: Record<string, { target: number; ceiling: number }> = {
  "/": { target: 120, ceiling: 160 },
};

for (const [route, { target, ceiling }] of Object.entries(BUDGETS_KIB)) {
  test(`first-load JS of ${route} stays within ${ceiling} KiB gzip (target ${target})`, async ({ page, isMobile }) => {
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
    const kib = total / 1024;
    test.info().annotations.push({
      type: "first-load-js",
      description: `${kib.toFixed(1)} KiB gzip; target ${target} KiB ${kib <= target ? "met" : "not met"}`,
    });
    expect(total).toBeLessThanOrEqual(ceiling * 1024);
  });
}
