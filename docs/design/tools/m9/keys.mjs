#!/usr/bin/env node
// Presses a key sequence on a page and reports whether the page broke after
// each step: node keys.mjs <path> <key> [key …]   ("click" clicks the detail)
import { join } from 'node:path';
import { newContext, readMeta, closeBrowser, settle, OUT } from './lib.mjs';

const [p, ...keys] = process.argv.slice(2);
const { orgId } = readMeta();
const context = await newContext({ account: process.env.ACCOUNT ?? 'manager', width: Number(process.env.W ?? 1440), theme: process.env.THEME ?? 'light' });
const page = await context.newPage();
page.on('console', (m) => { if (m.type() === 'error' && !/Content Security/.test(m.text())) console.log('  console:', m.text().slice(0, 200)); });
await page.goto(p.replace('{org}', `/app/${orgId}`));
await settle(page, 800);
const state = async (s) => console.log(s.padEnd(10), (await page.getByText('Něco se pokazilo').count()) ? 'BROKEN' : 'ok', '| focus:', await page.evaluate(() => {
  const a = document.activeElement; const st = getComputedStyle(a);
  return `${a.tagName.toLowerCase()} "${(a.getAttribute('aria-label') ?? a.textContent ?? '').trim().slice(0, 30)}" outline=${st.outlineStyle}`;
}));
await state('loaded');
let i = 0;
for (const k of keys) {
  if (k === 'click') await page.locator('body').click({ position: { x: 900, y: 600 } });
  else if (k.startsWith('wait')) await page.waitForTimeout(Number(k.slice(4)));
  else await page.keyboard.press(k);
  await page.waitForTimeout(250);
  await state(k);
  if (process.env.SHOT) await page.screenshot({ path: join(OUT, `${process.env.SHOT}-${++i}.png`) });
}
await context.close();
await closeBrowser();
