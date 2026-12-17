#!/usr/bin/env node
// Import workbench edge states and the column mapper with the AI mapping
// suggestion (AI_PROVIDER=fake). Uploads edge-case files, never imports them.
import { join, resolve } from 'node:path';
import { newContext, readMeta, closeBrowser, settle, OUT } from './lib.mjs';

const { orgId } = readMeta();
const EDGE = resolve(process.env.FIXTURES ?? 'tests/fixtures/generated/edge');
const files = ['UNSEEN_LAYOUT.xlsx', 'Rosnicka_chyby.csv', 'statement.pdf', 'legacy.xls', 'empty.csv', 'too-many-sheets.xlsx'].map((f) => join(EDGE, f));

for (const [width, theme] of [[1440, 'light'], [375, 'light'], [1440, 'dark'], [768, 'light']]) {
  const context = await newContext({ account: 'manager', width, theme });
  const page = await context.newPage();
  page.on('console', (m) => { if (m.type() === 'error' && !/Content Security Policy/.test(m.text())) console.log('console:', m.text().slice(0, 160)); });
  const shot = (n, fullPage = false) => page.screenshot({ path: join(OUT, `${n}-${width}-${theme}.png`), fullPage });
  await page.goto(`/app/${orgId}/statements/import`);
  await settle(page);
  await page.locator('input[type=file]').first().setInputFiles(files);
  await page.waitForTimeout(4000);
  await shot('wb-edge');
  await shot('wb-edge-full', true);
  if (width === 1440 && theme === 'light') console.log((await page.locator('main').innerText()).slice(0, 1800));
  // focus the errors file to see the preview with row errors
  const errs = page.getByText('Rosnicka_chyby.csv', { exact: true }).first();
  if (await errs.count()) {
    await errs.click();
    await page.waitForTimeout(800);
    await shot('wb-row-errors');
  }
  const map = page.getByRole('button', { name: /Namapovat/ }).first();
  if (await map.count()) {
    await map.click();
    await page.waitForTimeout(1200);
    await shot('mapper-open');
    const suggest = page.getByRole('button', { name: /Navrhnout mapování/ });
    console.log(width, theme, 'suggest buttons:', await suggest.count());
    if (await suggest.count()) {
      const box = await suggest.first().boundingBox();
      console.log('suggest button box', JSON.stringify(box));
      await suggest.first().click();
      await page.waitForTimeout(250);
      await shot('mapper-suggesting');
      await page.waitForTimeout(4000);
      await shot('mapper-suggested');
      if (width === 1440 && theme === 'light') console.log((await page.getByRole('dialog').innerText()).slice(0, 2500));
    }
  } else console.log('no map button');
  await context.close();
}
await closeBrowser();
