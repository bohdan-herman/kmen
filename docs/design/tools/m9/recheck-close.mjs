#!/usr/bin/env node
// Re-check of the storno decision on the local demo copy: close November (write the
// open exceptions off), then the November storno waits must leave the deadlines.
// Destructive on the local demo only; the nightly reset (30 1 * * * Cron) restores it.
import { join } from 'node:path';
import { newContext, readMeta, closeBrowser, settle, OUT } from './lib.mjs';
const { orgId } = readMeta();
const ids = JSON.parse(process.env.IDS);
const o = `/app/${orgId}`;
const context = await newContext({ account: 'manager', width: 1440 });
const page = await context.newPage();
const overdue = async () => {
  await page.goto(`${o}/deadlines?show=overdue`); await settle(page, 800);
  const more = page.getByRole('button', { name: /Zobrazit všech/ }).first();
  if (await more.count()) { await more.click(); await page.waitForTimeout(3000); }
  const t = (await page.locator('main').innerText()).split(/Tento týden/)[0];
  return `${t.match(/Po termínu \((\d+)\)/)?.[0]} storno=${(t.match(/Čekáme storno/g) ?? []).length} renewals=${(t.match(/Odeslat výpověď/g) ?? []).length}`;
};
const overview = async () => { await page.goto(o); await settle(page, 600); return (await page.locator('main').innerText()).match(/Termíny tento týden[\s\S]{0,80}/)?.[0].replace(/\n+/g, ' · '); };
console.log('before:', await overdue(), '|', await overview());
await page.goto(`${o}/periods/${ids.periodOpen}?close=1`); await settle(page, 1500);
const d = page.getByRole('alertdialog').or(page.getByRole('dialog')).first();
await d.getByText('Odepsat je a uzavřít').click();
await page.waitForTimeout(300);
await d.getByRole('button', { name: /^Uzavřít listopad 2026$/ }).click();
await page.waitForTimeout(8000);
await page.screenshot({ path: join(OUT, 'rc-closed-november-1440-light.png') });
console.log('after close url', page.url().replace(/.*\/app\/[^/]+/, ''), (await page.locator('main').innerText()).slice(0, 200).replace(/\n+/g, ' · '));
console.log('after:', await overdue(), '|', await overview());
await page.screenshot({ path: join(OUT, 'rc-overview-after-close-1440-light.png') });
await page.goto(`${o}/deadlines`); await settle(page, 800);
await page.screenshot({ path: join(OUT, 'rc-deadlines-after-close-1440-light.png') });
await context.close();
await closeBrowser();
