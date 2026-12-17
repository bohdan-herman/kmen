#!/usr/bin/env node
// Re-check M8: Shift+x selects the whole group (37), claim → 70; m4 bulk bar; n7 toast.
import { join } from 'node:path';
import { newContext, readMeta, closeBrowser, settle, OUT } from './lib.mjs';
const { orgId } = readMeta();
const context = await newContext({ account: 'manager', width: 1440, theme: 'light' });
const page = await context.newPage();
const shot = (n) => page.screenshot({ path: join(OUT, `rc-tri-${n}-1440-light.png`) });
const count = async () => (await page.locator('main').innerText()).match(/(\d[\d\s]*) otevřených/)?.[1]?.replace(/\s/g, '');
await page.goto(`/app/${orgId}/exceptions`); await settle(page, 800);
console.log('start', await count());
await page.goto(`/app/${orgId}/exceptions?kind=missing_payment`); await settle(page, 800);
await page.locator('body').click({ position: { x: 900, y: 600 } });
await page.keyboard.press('j');
const t0 = Date.now();
await page.keyboard.press('Shift+X');
for (const ms of [300, 1500, 4000]) {
  await page.waitForTimeout(ms);
  console.log(`bar @${Date.now() - t0}ms:`, (await page.locator('main').innerText()).match(/\d+ vybran[^\n]*/)?.[0]);
}
await shot('group-selected');
const bar = page.locator('main').getByText(/vybran/).first();
console.log('bar box', JSON.stringify(await bar.boundingBox()));
await page.keyboard.press('c');
await page.waitForTimeout(300);
await shot('claim-300ms');
await page.waitForTimeout(3000);
await shot('claim-done');
console.log('toast:', (await page.locator('[role=status], [role=alert]').allInnerTexts()).join(' | ').slice(0, 300));
await page.goto(`/app/${orgId}/exceptions`); await settle(page, 800);
console.log('after claim', await count());
await shot('after-claim');
await context.close();
await closeBrowser();
