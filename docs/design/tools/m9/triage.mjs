#!/usr/bin/env node
// The demo script in the inbox through the keyboard: shortcuts sheet,
// selection, bulk bar, resolve menu, the LP- rule (247 → 107), the 37
// missing payments to the claim list (→ 70), two amount mismatches (→ 68).
// Captures each step at 1440 light and reports the counter and timings.
import { join } from 'node:path';
import { newContext, readMeta, closeBrowser, settle, OUT } from './lib.mjs';

const { orgId } = readMeta();
const context = await newContext({ account: 'manager', width: 1440, theme: 'light' });
const page = await context.newPage();
page.on('console', (m) => { if (m.type() === 'error' && !/Content Security/.test(m.text())) console.log('console:', m.text().slice(0, 160)); });
const shot = (n) => page.screenshot({ path: join(OUT, `tri-${n}-1440-light.png`) });
const count = async () => (await page.locator('main').innerText()).match(/(\d[\d\s]*) otevřených/)?.[1]?.replace(/\s/g, '');
const focusInfo = () => page.evaluate(() => {
  const a = document.activeElement;
  const s = getComputedStyle(a);
  return `${a.tagName.toLowerCase()}[${a.getAttribute('role') ?? ''}] "${(a.getAttribute('aria-label') ?? a.textContent ?? '').trim().slice(0, 40)}" outline=${s.outlineStyle} ${s.outlineWidth} ${s.outlineColor}`;
});

await page.goto(`/app/${orgId}/exceptions`);
await settle(page, 800);
console.log('open', await count());
await page.locator('body').click({ position: { x: 900, y: 600 } });
await page.keyboard.press('?');
await page.waitForTimeout(400);
await shot('shortcuts');
await page.keyboard.press('Escape');
for (let i = 0; i < 3; i++) await page.keyboard.press('j');
await page.waitForTimeout(300);
console.log('after jjj focus:', await focusInfo());
await shot('jjj');
await page.keyboard.press('x');
await page.keyboard.press('j');
await page.keyboard.press('x');
await page.keyboard.press('j');
await page.keyboard.press('x');
await page.waitForTimeout(300);
await shot('bulk-3');
await page.keyboard.press('e');
await page.waitForTimeout(300);
await shot('resolve-menu');
await page.keyboard.press('Escape');
await page.keyboard.press('Escape');
await page.waitForTimeout(300);
// tab order check from the top of the page
await page.keyboard.press('Tab');
const order = [];
for (let i = 0; i < 14; i++) { order.push(await focusInfo()); await page.keyboard.press('Tab'); }
console.log('TAB ORDER\n ' + order.join('\n '));
await shot('tab-focus');

// rule 247 -> 107
await page.getByRole('button', { name: /Vytvořit pravidlo/ }).first().click();
await page.waitForTimeout(500);
await shot('rule-dialog');
console.log('rule dialog:', (await page.getByRole('alertdialog').or(page.getByRole('dialog')).innerText()).replace(/\n+/g, ' | ').slice(0, 400));
const t0 = Date.now();
await page.getByRole('alertdialog').or(page.getByRole('dialog')).getByRole('button', { name: /Vytvořit pravidlo/ }).click();
await page.waitForTimeout(120);
await shot('rule-120ms');
await page.waitForTimeout(600);
await shot('rule-700ms');
await page.waitForFunction(() => /\b107 otevřených/.test(document.body.innerText), null, { timeout: 60000 }).catch(() => console.log('107 not reached'));
console.log('rule → 107 after', Date.now() - t0, 'ms; now', await count());
await page.waitForTimeout(800);
await shot('rule-done');

// 37 missing payments to the claim list
await page.goto(`/app/${orgId}/exceptions?kind=missing_payment`);
await settle(page, 800);
await page.locator('body').click({ position: { x: 900, y: 600 } });
await page.keyboard.press('j');
await page.keyboard.press('Shift+X');
await page.waitForTimeout(400);
await shot('group-selected');
console.log('bulk bar:', (await page.locator('main').innerText()).match(/\d+ vybran[^\n]*/)?.[0]);
const t1 = Date.now();
await page.keyboard.press('c');
await page.waitForTimeout(300);
await shot('claim-300ms');
await page.waitForTimeout(2500);
await shot('claim-done');
console.log('claim toast:', (await page.locator('[role=status], [role=alert]').allInnerTexts()).join(' | ').slice(0, 300));
await page.goto(`/app/${orgId}/exceptions`);
await settle(page, 600);
console.log('after claim', await count(), Date.now() - t1, 'ms');

// two amount mismatches as claim raised
await page.goto(`/app/${orgId}/exceptions?kind=amount_mismatch`);
await settle(page, 800);
await page.locator('body').click({ position: { x: 900, y: 600 } });
await page.keyboard.press('j');
await page.keyboard.press('x');
await page.keyboard.press('j');
await page.keyboard.press('x');
await page.keyboard.press('c');
await page.waitForTimeout(2500);
await shot('mismatch-claimed');
await page.goto(`/app/${orgId}/exceptions`);
await settle(page, 600);
console.log('final', await count());
await shot('after-68');
await context.close();
await closeBrowser();
