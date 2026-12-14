#!/usr/bin/env node
// States that need an interaction: close-period and adjustment dialogs,
// policy form validation, loading skeletons (RSC responses delayed), offline,
// English copy and dates, reduced motion. Never confirms a destructive action.
import { join } from 'node:path';
import { newContext, readMeta, closeBrowser, settle, OUT } from './lib.mjs';

const { orgId } = readMeta();
const ids = JSON.parse(process.env.IDS ?? '{}');
const o = `/app/${orgId}`;
const only = process.argv[2] ? new RegExp(process.argv[2]) : null;
const step = async (name, fn) => {
  if (only && !only.test(name)) return;
  try { await fn(); } catch (e) { console.log('FAIL', name, String(e.message).split('\n')[0]); }
};
const open = async (opts, path) => {
  const context = await newContext({ account: 'manager', ...opts });
  const page = await context.newPage();
  if (path) { await page.goto(path); await settle(page, 600); }
  return { context, page, shot: (n, full = false) => page.screenshot({ path: join(OUT, `${n}-${opts.width ?? 1440}-${opts.theme ?? 'light'}${opts.locale === 'en' ? '-en' : ''}.png`), fullPage: full }) };
};
const dialogText = async (page) => (await page.getByRole('alertdialog').or(page.getByRole('dialog')).first().innerText()).replace(/\n+/g, ' | ').slice(0, 600);

await step('close', async () => {
  for (const width of [1440, 375]) {
    const { context, page, shot } = await open({ width }, `${o}/periods/${ids.periodOpen}`);
    await page.getByRole('button', { name: 'Uzavřít období' }).first().click();
    await page.waitForTimeout(1500);
    await shot('close-dialog');
    const box = await page.getByRole('alertdialog').or(page.getByRole('dialog')).first().boundingBox();
    console.log(width, 'close dialog box:', JSON.stringify(box), 'scrollY', await page.evaluate(() => window.scrollY));
    if (width === 1440) console.log('close dialog:', await dialogText(page));
    await context.close();
  }
});

await step('adjust', async () => {
  for (const width of [1440, 375]) {
    const { context, page, shot } = await open({ width }, `${o}/periods/${ids.periodOpen}`);
    await page.getByRole('button', { name: 'Vytvořit úpravu' }).click();
    await page.waitForTimeout(500);
    await shot('adjust-dialog');
    const d = page.getByRole('dialog');
    const submit = d.getByRole('button', { name: /Uložit|Vytvořit/ }).last();
    await submit.click().catch(() => {});
    await page.waitForTimeout(400);
    await shot('adjust-invalid');
    if (width === 1440) console.log('adjust dialog:', await dialogText(page));
    await context.close();
  }
});

await step('policyform', async () => {
  for (const width of [1440, 375]) {
    const { context, page, shot } = await open({ width }, `${o}/book/new`);
    await page.getByLabel('Číslo smlouvy').fill('7399078');
    await page.getByLabel('Pojistné za rok (Kč)').fill('0');
    const save = page.getByRole('button', { name: 'Uložit smlouvu' });
    console.log(width, 'save disabled before input?', await save.isDisabled());
    await save.click({ trial: false, force: true }).catch(() => {});
    await page.waitForTimeout(800);
    await shot('policy-invalid', true);
    console.log(width, 'focus after submit:', await page.evaluate(() => document.activeElement?.getAttribute('name') ?? document.activeElement?.tagName));
    if (width === 1440) console.log('alerts:', (await page.locator('[role=alert], [id$=-error], .text-danger-text').allInnerTexts()).join(' | ').slice(0, 500));
    await context.close();
  }
});

await step('loading', async () => {
  for (const [width, target, link] of [[1440, 'book', 'Kmen'], [1440, 'exceptions', 'Výjimky'], [1440, 'deadlines', 'Termíny'], [375, 'book', 'Kmen'], [1440, 'periods', 'Období a výplaty'], [1440, 'clients', 'Klienti']]) {
    const { context, page, shot } = await open({ width }, `${o}/settings/profile`);
    await page.route('**/*', async (route) => {
      if (route.request().headers()['rsc'] === '1') await new Promise((r) => setTimeout(r, 4000));
      await route.continue();
    });
    await page.getByRole('link', { name: link, exact: true }).first().click();
    await page.waitForTimeout(900);
    await shot(`loading-${target}`);
    await context.close();
  }
});

await step('offline', async () => {
  for (const width of [375, 1440]) {
    const { context, page, shot } = await open({ width }, `${o}/exceptions?kind=amount_mismatch`);
    await context.setOffline(true);
    await page.waitForTimeout(600);
    if (width === 375) await page.locator('main li, main [role=option]').filter({ hasText: 'Kč' }).first().click().catch(() => {});
    await page.waitForTimeout(600);
    await shot('offline-exceptions');
    await context.setOffline(false);
    await context.close();
  }
  const { context, page, shot } = await open({ width: 375 }, o);
  await context.setOffline(true);
  await page.waitForTimeout(600);
  await shot('offline-overview');
  await context.close();
});

await step('english', async () => {
  for (const [name, path] of [['en-overview', o], ['en-exceptions', `${o}/exceptions`], ['en-deadlines', `${o}/deadlines`], ['en-periods', `${o}/periods`], ['en-book', `${o}/book`], ['en-sign-in', '/sign-in']]) {
    for (const width of [1440, 375]) {
      const { context, page, shot } = await open({ width, locale: 'en' }, path);
      await shot(name);
      const text = await page.locator('main').innerText().catch(() => '');
      const cz = text.match(/[ěščřžůťďň][^\n]{0,30}/gi)?.filter((s) => !/Dvořák|Krejčí|Šťast|Řezní|Kučer|Horáč|Jelín|Ďuri|Beneš|Černá|Fial|Novák|Svobod|Marko|Bartoš|Zelen|Pokorn|Mlýn|Přístav|Rosnič|Ledňá|Sedmik|Skaln|Vltav|Lipov|Bráz|ř|č|š|ž|ý/i.test(s.slice(0, 12)));
      const dates = text.match(/\b\d{1,2}\/\d{1,2}\/\d{4}\b|\b\d{1,2}\. \d{1,2}\. \d{4}\b/g)?.slice(0, 3);
      if (width === 1440) console.log(name, 'czech-left:', (cz ?? []).slice(0, 5).join(' / '), '| date samples:', dates?.join(', '));
      await context.close();
    }
  }
});

await step('motion', async () => {
  for (const reducedMotion of ['no-preference', 'reduce']) {
    const context = await newContext({ account: 'manager', width: 1440, reducedMotion });
    const page = await context.newPage();
    await page.goto(`${o}/periods/${ids.periodOpen}`);
    await settle(page, 500);
    await page.getByRole('button', { name: 'Vytvořit úpravu' }).click();
    await page.waitForTimeout(30);
    const info = await page.evaluate(() => {
      const d = document.querySelector('[role=dialog]');
      const els = [d, d?.parentElement, d?.parentElement?.parentElement].filter(Boolean);
      return els.map((e) => { const s = getComputedStyle(e); return `${s.animationName}/${s.animationDuration} t=${s.transitionDuration} ${s.transform.slice(0, 40)} op=${s.opacity}`; }).join(' ; ');
    });
    console.log('motion', reducedMotion, info);
    await context.close();
  }
});

await closeBrowser();
