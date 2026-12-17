#!/usr/bin/env node
// Runs the demo's waiting-month import through the real UI (statements
// library → workbench → import) and captures the workbench at each stage at
// 1440 light, plus timings. Run once on a fresh demo.
import { join } from 'node:path';
import { newContext, readMeta, closeBrowser, settle, OUT } from './lib.mjs';

const { orgId } = readMeta();
const width = Number(process.env.W ?? 1440);
const context = await newContext({ account: 'manager', width, theme: 'light' });
const page = await context.newPage();
const shot = (n) => page.screenshot({ path: join(OUT, `${n}-${width}-light.png`) });
page.on('console', (m) => { if (m.type() === 'error') console.log('console:', m.text().slice(0, 200)); });

await page.goto(`/app/${orgId}/statements`);
await settle(page);
const t0 = Date.now();
await page.getByRole('button', { name: /Importovat výpisy/ }).or(page.getByRole('link', { name: /Importovat výpisy/ })).first().click();
await page.waitForURL(/statements\/import/);
for (const ms of [300, 1500, 4000]) {
  await page.waitForTimeout(ms);
  await shot(`import-detect-${ms}`);
}
await settle(page, 1500);
await shot('import-ready');
console.log('ready after', Date.now() - t0, 'ms');
console.log((await page.locator('main').innerText()).slice(0, 2500));
if (process.env.GO === '1') {
  const btn = page.getByRole('button', { name: /^Importovat/ }).last();
  console.log('button:', await btn.innerText());
  await btn.click();
  const t1 = Date.now();
  for (const ms of [500, 2000, 5000]) {
    await page.waitForTimeout(ms);
    await shot(`import-running-${ms}`);
  }
  await page.getByText(/spárováno/).first().waitFor({ timeout: 180000 }).catch(() => {});
  await page.waitForFunction(() => /Otevřít výjimky/.test(document.body.innerText), null, { timeout: 240000 }).catch(() => console.log('no summary'));
  console.log('import done after', Date.now() - t1, 'ms');
  await settle(page, 1000);
  await shot('import-done');
  await page.screenshot({ path: join(OUT, `import-done-full-${width}-light.png`), fullPage: true });
  console.log((await page.locator('main').innerText()).slice(0, 2500));
}
await context.close();
await closeBrowser();
