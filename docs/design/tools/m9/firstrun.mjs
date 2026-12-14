#!/usr/bin/env node
// First-run states: signs up a new owner of a new organisation (long Czech
// name), captures every empty screen at 375 and 1440 light, the invitation
// dialog and link, the invitation page signed out, and sign-in errors.
import { join } from 'node:path';
import { newContext, saveState, writeMeta, readMeta, closeBrowser, settle, OUT } from './lib.mjs';

const run = Math.random().toString(36).slice(2, 6);
const PASSWORD = 'kůň skáče přes 3 ploty';
const email = `jaroslava.${run}@sťastny-durovic.cz`.replace('ť', 't');

let { freshOrg } = readMeta();
if (!freshOrg) {
  const context = await newContext({ width: 1440 });
  const page = await context.newPage();
  await page.goto('/sign-up');
  await settle(page);
  await page.getByLabel('Jméno a příjmení').fill('Jaroslava Šťastná-Dvořáčková');
  await page.getByLabel('Název organizace').fill('Šťastný & Ďurovič, nezávislí pojišťovací makléři s.r.o.');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Heslo', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Vytvořit účet' }).click();
  await page.waitForURL(/\/app\/[0-9a-f-]{36}/, { timeout: 30000 });
  await settle(page);
  freshOrg = page.url().match(/\/app\/([0-9a-f-]{36})/)[1];
  writeMeta({ freshOrg, freshEmail: email });
  await saveState(context, 'owner');
  await context.close();
}
const o = `/app/${freshOrg}`;
const screens = [['fr-overview', o], ['fr-statements', `${o}/statements`], ['fr-import', `${o}/statements/import`], ['fr-exceptions', `${o}/exceptions`], ['fr-book', `${o}/book`], ['fr-clients', `${o}/clients`], ['fr-deadlines', `${o}/deadlines`], ['fr-periods', `${o}/periods`], ['fr-members', `${o}/settings/members`], ['fr-organization', `${o}/settings/organization`], ['fr-insurers', `${o}/settings/insurers`]];
for (const [name, path] of screens) {
  for (const width of [375, 1440]) {
    const context = await newContext({ account: 'owner', width });
    const page = await context.newPage();
    await page.goto(path);
    await settle(page, 500);
    await page.screenshot({ path: join(OUT, `${name}-${width}-light.png`) });
    if (width === 1440) console.log(name, '|', (await page.locator('main').innerText()).replace(/\n+/g, ' · ').slice(0, 260));
    await context.close();
  }
}
// invitation: dialog, link ready, accept page signed out
for (const width of [1440, 375]) {
  const context = await newContext({ account: 'owner', width });
  const page = await context.newPage();
  await page.goto(`${o}/settings/members`);
  await settle(page, 500);
  await page.getByRole('button', { name: 'Pozvat' }).click();
  await page.waitForTimeout(500);
  await page.screenshot({ path: join(OUT, `fr-invite-dialog-${width}-light.png`) });
  const dialog = page.getByRole('dialog');
  const name = dialog.getByLabel(/Jméno poradce/);
  if (await name.count()) await name.fill('Ondřej Svoboda');
  await dialog.getByRole('button', { name: 'Vytvořit odkaz' }).click();
  await page.waitForTimeout(1200);
  await page.screenshot({ path: join(OUT, `fr-invite-link-${width}-light.png`) });
  const link = (await dialog.innerText()).match(/https?:\/\/\S+invite#\S+/)?.[0];
  console.log('invite link found:', Boolean(link));
  await context.close();
  if (link && width === 1440) {
    for (const w of [1440, 375]) {
      const anon = await newContext({ width: w });
      const p = await anon.newPage();
      await p.goto(link.replace(/^https?:\/\/[^/]+/, ''));
      await settle(p, 800);
      await p.screenshot({ path: join(OUT, `fr-invite-accept-${w}-light.png`) });
      if (w === 1440) console.log('invite page |', (await p.locator('main').innerText()).replace(/\n+/g, ' · ').slice(0, 300));
      await anon.close();
    }
  }
}
// sign-in wrong credentials
{
  const context = await newContext({ width: 375 });
  const page = await context.newPage();
  await page.goto('/sign-in');
  await settle(page);
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Heslo', { exact: true }).fill('špatné heslo 123');
  await page.getByRole('button', { name: 'Přihlásit se' }).click();
  await page.waitForTimeout(1500);
  await page.screenshot({ path: join(OUT, 'signin-wrong-375-light.png') });
  console.log('wrong creds focus:', await page.evaluate(() => document.activeElement?.getAttribute('name') ?? document.activeElement?.id));
  await context.close();
}
await closeBrowser();
