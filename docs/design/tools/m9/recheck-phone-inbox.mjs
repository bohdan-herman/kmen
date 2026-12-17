#!/usr/bin/env node
// Re-check: the phone inbox detail (M10) — full-screen detail, sticky decision row.
import { join } from 'node:path';
import { newContext, readMeta, closeBrowser, settle, OUT } from './lib.mjs';

const { orgId } = readMeta();
const o = `/app/${orgId}`;
for (const [theme, path, who] of [['light', `${o}/exceptions`, 'Svoboda Ivo'], ['dark', `${o}/exceptions`, 'Svoboda Ivo'], ['light', `${o}/exceptions?kind=missing_payment`, 'Kučerová Kateřina'], ['dark', `${o}/exceptions?kind=missing_payment`, 'Kučerová Kateřina']]) {
  const context = await newContext({ account: 'manager', width: 375, theme });
  const page = await context.newPage();
  await page.goto(path);
  await settle(page, 600);
  const n = path.includes('missing') ? 'missing' : 'unknown';
  await page.getByText(who, { exact: true }).first().click();
  await page.waitForTimeout(1500);
  await page.screenshot({ path: join(OUT, `rc-inbox-detail-${n}-375-${theme}.png`) });
  const info = await page.evaluate(() => {
    const bs = [...document.querySelectorAll('button, a')].filter((b) => { const r = b.getBoundingClientRect(); return r.width > 0 && r.top > window.innerHeight - 220 && r.bottom <= window.innerHeight + 1; });
    return bs.map((b) => `${(b.textContent || b.getAttribute('aria-label') || '').trim().slice(0, 30)}(${Math.round(b.getBoundingClientRect().height)}h@y${Math.round(b.getBoundingClientRect().top)})`).join(' | ');
  });
  console.log(theme, n, page.url().replace(/.*\/app\/[^/]+/, ''), '| bottom:', info);
  await page.mouse.wheel(0, 1200);
  await page.waitForTimeout(500);
  await page.screenshot({ path: join(OUT, `rc-inbox-detail-${n}-scrolled-375-${theme}.png`) });
  const info2 = await page.evaluate(() => [...document.querySelectorAll('button')].filter((b) => { const r = b.getBoundingClientRect(); return r.width > 0 && r.top > window.innerHeight - 220 && r.bottom <= window.innerHeight + 1; }).map((b) => `${b.textContent.trim().slice(0, 20)}@y${Math.round(b.getBoundingClientRect().top)}`).join(' | '));
  console.log('   after scroll bottom:', info2);
  // back
  const back = page.getByRole('button', { name: /Zpět|Back/ }).or(page.getByRole('link', { name: /Zpět/ }));
  console.log('   back controls:', await back.count());
  await context.close();
}
await closeBrowser();
