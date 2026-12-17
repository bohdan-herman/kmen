#!/usr/bin/env node
// DOM facts the screenshots cannot show: the phone tab bar's reach, how many
// deadline rows render at once, and touch sizes of the inbox's "Vybrat".
import { newContext, readMeta, closeBrowser, settle } from './lib.mjs';

const { orgId } = readMeta();
const o = `/app/${orgId}`;
const run = async (width, path, fn) => {
  const context = await newContext({ account: 'manager', width });
  const page = await context.newPage();
  await page.goto(path);
  await settle(page, 800);
  console.log(path.replace(o, '{org}'), width, JSON.stringify(await page.evaluate(fn)));
  await context.close();
};
await run(375, o, () => [...document.querySelectorAll('nav')].filter((n) => n.getBoundingClientRect().bottom > 700).map((n) => ({
  scrollW: n.scrollWidth, clientW: n.clientWidth, overflowX: getComputedStyle(n).overflowX,
  items: [...n.querySelectorAll('a')].map((a) => `${a.textContent.trim()}@${Math.round(a.getBoundingClientRect().left)}-${Math.round(a.getBoundingClientRect().right)}`),
})));
await run(1440, `${o}/deadlines`, () => ({
  rows: document.querySelectorAll('main li').length,
  domNodes: document.querySelectorAll('main *').length,
  loadMore: [...document.querySelectorAll('main button')].filter((b) => /Načíst další|Zobrazit/.test(b.textContent)).map((b) => b.textContent.trim()),
}));
await closeBrowser();
