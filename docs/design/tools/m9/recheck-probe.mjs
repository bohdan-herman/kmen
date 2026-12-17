#!/usr/bin/env node
// Re-check probes: book table widths per viewport, checkbox hit areas, overdue composition.
import { newContext, readMeta, closeBrowser, settle } from './lib.mjs';
const { orgId } = readMeta();
const o = `/app/${orgId}`;
for (const width of [768, 1024, 1440]) {
  const context = await newContext({ account: 'manager', width });
  const page = await context.newPage();
  await page.goto(`${o}/book`); await settle(page, 600);
  const r = await page.evaluate(() => {
    const t = document.querySelector('main table');
    if (!t) return 'no table';
    let sc = t.parentElement; while (sc && sc !== document.body && getComputedStyle(sc).overflowX === 'visible') sc = sc.parentElement;
    const ths = [...t.querySelectorAll('thead th')].filter((th) => th.getBoundingClientRect().width > 0).map((th) => `${th.textContent.trim() || '□'}:${Math.round(th.getBoundingClientRect().left)}-${Math.round(th.getBoundingClientRect().right)}`);
    const cb = t.querySelector('tbody input[type=checkbox]');
    const lab = cb?.closest('label') ?? cb?.parentElement;
    const lr = lab?.getBoundingClientRect();
    return `scroller ${sc?.tagName} client=${sc?.clientWidth} scroll=${sc?.scrollWidth} visibleRight=${Math.round(sc?.getBoundingClientRect().right)} | ${ths.join(' ')} | checkbox hit ${lab?.tagName} ${Math.round(lr?.width)}x${Math.round(lr?.height)}`;
  });
  console.log('BOOK', width, r);
  await context.close();
}
{
  const context = await newContext({ account: 'manager', width: 1440 });
  const page = await context.newPage();
  await page.goto(`${o}/deadlines?show=overdue`); await settle(page, 800);
  const more = page.getByRole('button', { name: /Zobrazit všech 3/ });
  if (await more.count()) { await more.first().click(); await page.waitForTimeout(2500); }
  const text = await page.locator('main').innerText();
  const over = text.split(/Tento týden/)[0];
  const kinds = {};
  for (const m of over.matchAll(/(Čekáme storno|Odeslat výpověď|Výpis|Výplata|Chybí výpis|[A-ZČŘŠŽ][a-zěščřžýáíéůú]+ [a-zěščřžýáíéůú]+):/g)) kinds[m[1]] = (kinds[m[1]] ?? 0) + 1;
  const dates = [...over.matchAll(/\b(\d{1,2})\. (\d{1,2})\. 2026\n/g)].map((m) => `${m[2]}`);
  const byMonth = {}; for (const d of dates) byMonth[d] = (byMonth[d] ?? 0) + 1;
  console.log('OVERDUE kinds', JSON.stringify(kinds), 'by month', JSON.stringify(byMonth));
  await context.close();
}
await closeBrowser();
