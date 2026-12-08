#!/usr/bin/env node
// Renders every prototype at 375×812 and 1440×900 in light and dark with
// Playwright (Chromium) into docs/design/screenshots/<name>-<width>-<theme>.png.
//
//   node docs/design/tools/screenshot.mjs            # all prototypes
//   node docs/design/tools/screenshot.mjs inbox book # some
//
// Needs `playwright` resolvable (npx playwright install chromium once).

import { readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const protoDir = join(root, 'docs/design/prototypes');
const outDir = join(root, 'docs/design/screenshots');
const only = process.argv.slice(2);
const names = readdirSync(protoDir)
  .filter((f) => f.endsWith('.html'))
  .map((f) => f.replace(/\.html$/, ''))
  .filter((n) => !only.length || only.includes(n));

const viewports = [
  { w: 375, h: 812, mobile: true },
  { w: 1440, h: 900, mobile: false },
];

const browser = await chromium.launch({ channel: 'chromium' });
for (const name of names) {
  for (const vp of viewports) {
    for (const theme of ['light', 'dark']) {
      const page = await browser.newPage({
        viewport: { width: vp.w, height: vp.h },
        deviceScaleFactor: 2,
        colorScheme: theme,
        isMobile: vp.mobile,
        hasTouch: vp.mobile,
        locale: 'cs-CZ',
      });
      // Fonts (Google Fonts) and icons (unpkg) come from CDNs in prototypes;
      // retry until both are really there so a flaky request never ends up in a
      // committed screenshot.
      for (let attempt = 1; ; attempt++) {
        await page.goto(pathToFileURL(join(protoDir, `${name}.html`)).href, { waitUntil: 'networkidle' });
        const ok = await page
          .waitForFunction(
            async () => {
              await document.fonts.ready;
              return (
                document.querySelector('svg.lucide') !== null &&
                document.fonts.check('14px "IBM Plex Sans"') &&
                document.fonts.check('14px "IBM Plex Mono"')
              );
            },
            null,
            { timeout: 15000 },
          )
          .then(() => true)
          .catch(() => false);
        if (ok) break;
        if (attempt === 3) throw new Error(`${name}: fonts or icons did not load`);
      }
      await page.waitForTimeout(250);
      const file = join(outDir, `${name}-${vp.w}-${theme}.png`);
      await page.screenshot({ path: file });
      console.log('wrote', file.replace(root + '/', ''));
      await page.close();
    }
  }
}
await browser.close();
