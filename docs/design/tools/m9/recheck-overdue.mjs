#!/usr/bin/env node
// Re-check probe: what the overdue deadlines are (kind, due date, arrival date).
import { newContext, readMeta, closeBrowser, settle } from './lib.mjs';
const { orgId } = readMeta();
const context = await newContext({ account: 'manager', width: 1440 });
const page = await context.newPage();
await page.goto(`/app/${orgId}/deadlines?show=overdue`); await settle(page, 800);
const more = page.getByRole('button', { name: /Zobrazit všech 3/ });
if (await more.count()) { await more.first().click(); await page.waitForTimeout(3000); }
const over = (await page.locator('main').innerText()).split(/Tento týden/)[0];
const rows = [...over.matchAll(/(\d{1,2}\. \d{1,2}\. 2026)\npo termínu (\d+) dn[íiy]?\n(Čekáme storno|Odeslat výpověď)[^\n]*\n[^\n]*?(?:dorazit do (\d{1,2}\. \d{1,2}\. 202\d))?/g)];
const ren = rows.filter((r) => r[3] === 'Odeslat výpověď');
const deadArrival = ren.filter((r) => { if (!r[4]) return false; const [d, m, y] = r[4].split('. ').map(Number); return new Date(y, m - 1, d) < new Date(2026, 11, 15); });
console.log('rows', rows.length, 'renewals', ren.length, 'oldest', ren.at(0)?.[1], ren.at(0)?.[4], 'newest', ren.at(-1)?.[1], ren.at(-1)?.[4], '| renewals whose arrival date has passed:', deadArrival.length);
console.log(over.slice(over.indexOf('Odeslat výpověď') - 60, over.indexOf('Odeslat výpověď') + 300));
await context.close();
await closeBrowser();
