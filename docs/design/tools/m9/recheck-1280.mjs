#!/usr/bin/env node
// Re-check probe: the book at the 1280 px desktop breakpoint.
import { join } from 'node:path';
import { newContext, readMeta, closeBrowser, settle, OUT } from './lib.mjs';
const { orgId } = readMeta();
const context = await newContext({ account: 'manager', width: 1440, extra: { viewport: { width: 1280, height: 800 } } });
const page = await context.newPage();
await page.goto(`/app/${orgId}/book`); await settle(page, 800);
await page.screenshot({ path: join(OUT, 'rc-book-1280-light.png') });
console.log(await page.evaluate(() => { const t = document.querySelector('main table'); let s = t.parentElement; while (getComputedStyle(s).overflowX === 'visible') s = s.parentElement; return `inner ${window.innerWidth} scroller client=${s.clientWidth} scroll=${s.scrollWidth}`; }));
await context.close();
await closeBrowser();
