#!/usr/bin/env node
// Signs in the two demo accounts through the sign-in page's demo buttons and
// stores their sessions; records the demo organisation's id.
import { newContext, saveState, writeMeta, closeBrowser, settle } from './lib.mjs';

for (const [account, label] of [['manager', 'Vstoupit jako manažerka'], ['advisor', 'Vstoupit jako poradce']]) {
  const context = await newContext({ account: undefined });
  const page = await context.newPage();
  await page.goto('/sign-in');
  await page.getByRole('button', { name: label }).click();
  await page.waitForURL(/\/app\/[0-9a-f-]{36}/, { timeout: 30000 });
  await settle(page);
  const orgId = page.url().match(/\/app\/([0-9a-f-]{36})/)[1];
  writeMeta({ orgId });
  await saveState(context, account);
  const nav = await page.locator('nav a').evaluateAll((as) => as.map((a) => `${a.textContent.trim()} -> ${a.getAttribute('href')}`));
  console.log(account, orgId, '\n ', [...new Set(nav)].join('\n  '));
  await context.close();
}
await closeBrowser();
