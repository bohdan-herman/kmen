#!/usr/bin/env node
// Probe one page: failed requests, console errors, offline banner, CSP
// violations, and (optionally) CLS. node probe.mjs <account> <path> [width]
import { newContext, readMeta, closeBrowser } from './lib.mjs';

const [account, p, w] = process.argv.slice(2);
const { orgId } = readMeta();
const context = await newContext({ account: account === 'anon' ? undefined : account, width: Number(w ?? 1440) });
const page = await context.newPage();
page.on('requestfailed', (r) => console.log('FAILED', r.method(), r.url().slice(0, 120), r.failure()?.errorText));
page.on('response', (r) => { if (r.status() >= 400) console.log('HTTP', r.status(), r.url().slice(0, 120)); });
page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) console.log('console', m.type(), m.text().slice(0, 240)); });
await page.addInitScript(() => {
  window.__cls = 0;
  new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__cls += e.value; }).observe({ type: 'layout-shift', buffered: true });
});
await page.goto(p.replace('{org}', `/app/${orgId}`));
await page.waitForTimeout(Number(process.env.WAIT ?? 4000));
console.log('offline banner:', await page.getByText('Jste offline').count());
console.log('CLS:', await page.evaluate(() => window.__cls.toFixed(4)));
console.log('file inputs visible:', await page.locator('input[type=file]').evaluateAll((els) => els.map((e) => getComputedStyle(e).display)));
await context.close();
await closeBrowser();
