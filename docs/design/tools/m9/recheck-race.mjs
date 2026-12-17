#!/usr/bin/env node
// Re-check probe: Shift+x then c before the group has loaded (amount mismatches).
import { join } from 'node:path';
import { newContext, readMeta, closeBrowser, settle, OUT } from './lib.mjs';
const { orgId } = readMeta();
const context = await newContext({ account: 'manager', width: 1440, theme: 'light' });
const page = await context.newPage();
const count = async () => (await page.locator('main').innerText()).match(/(\d[\d\s]*) otevřených/)?.[1]?.replace(/\s/g, '');
await page.goto(`/app/${orgId}/exceptions?kind=amount_mismatch`); await settle(page, 800);
console.log('start', await count());
await page.locator('body').click({ position: { x: 900, y: 600 } });
await page.keyboard.press('j');
await page.keyboard.press('Shift+X');
await page.waitForTimeout(250);
console.log('bar @250ms:', (await page.locator('main').innerText()).match(/\d+ vybran[^\n]*/)?.[0]);
await page.keyboard.press('c');
await page.waitForTimeout(3500);
await page.screenshot({ path: join(OUT, 'rc-tri-race-1440-light.png') });
console.log('toast:', (await page.locator('[role=status], [role=alert]').allInnerTexts()).filter(Boolean).join(' | ').slice(0, 300));
await page.goto(`/app/${orgId}/exceptions?kind=amount_mismatch`); await settle(page, 800);
console.log('after', await count());
await context.close();
await closeBrowser();
