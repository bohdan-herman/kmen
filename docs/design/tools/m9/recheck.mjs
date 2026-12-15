#!/usr/bin/env node
// Re-check of the M9 fix pass: the interactions the fixes changed — the phone
// bar and its Více sheet, the theme choice, the period page and its sheets on a
// phone, the phone inbox detail, target sizes, focus return, the policy form.
// Read-only except the theme cookie; never confirms a destructive action.
//
//   OUT_DIR=… IDS='{…}' node recheck.mjs [stepFilter]
import { join } from 'node:path';
import { newContext, readMeta, closeBrowser, settle, OUT, measure } from './lib.mjs';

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
  page.on('pageerror', (e) => console.log('pageerror:', String(e.message).slice(0, 160)));
  if (path) { await page.goto(path); await settle(page, 600); }
  const suffix = `${opts.width ?? 1440}-${opts.theme ?? 'light'}${opts.locale === 'en' ? '-en' : ''}`;
  return { context, page, shot: (n, full = false) => page.screenshot({ path: join(OUT, `rc-${n}-${suffix}.png`), fullPage: full }) };
};
const dlg = (page) => page.getByRole('alertdialog').or(page.getByRole('dialog')).first();
const boxIn = async (page, loc) => {
  const b = await loc.boundingBox();
  const vw = await page.evaluate(() => [window.innerWidth, window.innerHeight, document.documentElement.scrollWidth]);
  return `box=${JSON.stringify(b && Object.fromEntries(Object.entries(b).map(([k, v]) => [k, Math.round(v)])))} viewport=${vw[0]}x${vw[1]} docWidth=${vw[2]}`;
};
const focusInfo = (page) => page.evaluate(() => {
  const a = document.activeElement;
  return `${a?.tagName.toLowerCase()}[${a?.getAttribute('role') ?? ''}] "${(a?.getAttribute('aria-label') ?? a?.textContent ?? '').trim().slice(0, 50)}"`;
});

// B1 — phone bar: items, reach, Více sheet, theme from the sheet
await step('bar', async () => {
  for (const [account, locale, theme] of [['manager', 'cs', 'light'], ['manager', 'cs', 'dark'], ['manager', 'en', 'light'], ['advisor', 'cs', 'light'], ['advisor', 'en', 'dark']]) {
    const { context, page, shot } = await open({ account, locale, theme, width: 375 }, o);
    const bar = await page.evaluate(() => {
      const navs = [...document.querySelectorAll('nav')].filter((n) => { const r = n.getBoundingClientRect(); return r.bottom >= window.innerHeight - 2 && r.height < 120 && r.width > 300; });
      const n = navs[0];
      if (!n) return 'no bottom nav';
      const items = [...n.querySelectorAll('a, button')].map((a) => { const r = a.getBoundingClientRect(); return `${a.textContent.trim()}@${Math.round(r.x)}-${Math.round(r.right)}x${Math.round(r.height)}`; });
      return `scrollWidth=${n.scrollWidth} items=${items.join(' | ')}`;
    });
    console.log('BAR', account, locale, theme, bar);
    await shot(`bar-${account}`);
    const more = page.getByRole('button', { name: locale === 'en' ? 'More' : 'Více' });
    if (await more.count()) {
      await more.last().click();
      await page.waitForTimeout(500);
      await shot(`more-sheet-${account}`);
      console.log('  sheet', await boxIn(page, dlg(page)), '|', (await dlg(page).innerText()).replace(/\n+/g, ' · '));
      await page.keyboard.press('Escape');
      await page.waitForTimeout(300);
      console.log('  focus after Esc:', await focusInfo(page));
    } else {
      // advisor: Nastavení through the avatar menu
      const avatar = page.getByRole('button', { name: /Petr|Účet|Account|menu/i }).first();
      const header = await page.locator('header button').evaluateAll((bs) => bs.map((b) => (b.getAttribute('aria-label') ?? b.textContent).trim()));
      console.log('  header buttons:', header.join(' | '));
      await page.locator('header button').last().click();
      await page.waitForTimeout(400);
      await shot(`user-menu-${account}`);
      const menu = page.getByRole('menu').first();
      if (await menu.count()) console.log('  menu', await boxIn(page, menu), '|', (await menu.innerText()).replace(/\n+/g, ' · '));
      void avatar;
    }
    await context.close();
  }
});

// theme: choose Tmavý in the sheet, reload, then back to system
await step('theme', async () => {
  const { context, page, shot } = await open({ width: 375, theme: 'light' }, o);
  await page.getByRole('button', { name: 'Více' }).last().click();
  await page.waitForTimeout(400);
  await dlg(page).getByRole('button', { name: 'Tmavý' }).click();
  await page.waitForTimeout(500);
  console.log('THEME after click data-theme=', await page.evaluate(() => document.documentElement.dataset.theme), 'pressed:', await dlg(page).getByRole('button', { name: 'Tmavý' }).getAttribute('aria-pressed'));
  await shot('theme-dark-chosen');
  await page.keyboard.press('Escape');
  await page.reload();
  await settle(page, 500);
  console.log('  after reload data-theme=', await page.evaluate(() => document.documentElement.dataset.theme), 'bg=', await page.evaluate(() => getComputedStyle(document.body).backgroundColor));
  await shot('theme-dark-reloaded');
  await page.getByRole('button', { name: 'Více' }).last().click();
  await page.waitForTimeout(300);
  await dlg(page).getByRole('button', { name: 'Podle systému' }).click();
  await page.waitForTimeout(400);
  console.log('  reset data-theme=', await page.evaluate(() => document.documentElement.dataset.theme));
  await context.close();
  // desktop user menu
  for (const [width, theme] of [[1440, 'light'], [1440, 'dark'], [375, 'light']]) {
    const c = await open({ width, theme }, o);
    const trigger = width === 1440 ? c.page.getByRole('button', { name: /Petra Dvořáková/ }) : c.page.locator('header button').last();
    await trigger.first().click();
    await c.page.waitForTimeout(400);
    await c.shot('user-menu-manager');
    const menu = c.page.getByRole('menu').first();
    if (await menu.count()) console.log('USERMENU', width, theme, await boxIn(c.page, menu), '|', (await menu.innerText()).replace(/\n+/g, ' · '));
    await c.context.close();
  }
});

// tablet bar / sidebar at 768
await step('tablet', async () => {
  for (const theme of ['light', 'dark']) {
    const { context, page, shot } = await open({ width: 768, theme }, `${o}/periods/${ids.periodOpen}`);
    await shot('period-open');
    console.log('TABLET period', theme, JSON.stringify(await measure(page, 768)).slice(0, 300));
    await context.close();
  }
});

// B2 — period page on a phone, close and adjustment sheets
await step('period', async () => {
  for (const theme of ['light', 'dark']) {
    for (const [name, id] of [['period-open', ids.periodOpen], ['period-closed', ids.periodClosed]]) {
      const { context, page, shot } = await open({ width: 375, theme }, `${o}/periods/${id}`);
      await shot(name);
      await shot(`${name}-full`, true);
      console.log('PERIOD', name, theme, 'docWidth', await page.evaluate(() => document.documentElement.scrollWidth), JSON.stringify(await measure(page, 375)).slice(0, 400));
      await context.close();
    }
    for (const [label, n] of [['Uzavřít období', 'close-sheet'], ['Vytvořit úpravu', 'adjust-sheet']]) {
      const { context, page, shot } = await open({ width: 375, theme }, `${o}/periods/${ids.periodOpen}`);
      const btn = page.getByRole('button', { name: label }).first();
      console.log(n, 'buttons', await page.getByRole('button', { name: label }).count());
      await btn.scrollIntoViewIfNeeded();
      await btn.click();
      await page.waitForTimeout(1500);
      await shot(n);
      console.log('SHEET', n, theme, await boxIn(page, dlg(page)), '|', (await dlg(page).innerText()).replace(/\n+/g, ' · ').slice(0, 500));
      if (n === 'adjust-sheet') {
        await dlg(page).getByRole('button', { name: /Uložit|Vytvořit/ }).last().click().catch(() => {});
        await page.waitForTimeout(400);
        await shot('adjust-invalid');
        console.log('  focus after invalid submit:', await focusInfo(page));
      }
      const close = dlg(page).getByRole('button', { name: /Zavřít|Zrušit/ });
      console.log('  close buttons:', (await close.allInnerTexts()).join(' | '), 'aria:', await close.evaluateAll((b) => b.map((x) => x.getAttribute('aria-label'))));
      await context.close();
    }
  }
  // desktop close dialog regression
  const { context, page, shot } = await open({ width: 1440, theme: 'light' }, `${o}/periods/${ids.periodOpen}`);
  await shot('period-open');
  await page.getByRole('button', { name: 'Uzavřít období' }).first().click();
  await page.waitForTimeout(1500);
  await shot('close-dialog');
  console.log('CLOSE 1440', await boxIn(page, dlg(page)), '|', (await dlg(page).innerText()).replace(/\n+/g, ' · ').slice(0, 600));
  await context.close();
});

// m21 — periods list primary opens the dialog on arrival
await step('periods', async () => {
  for (const width of [1440, 375]) {
    const { context, page, shot } = await open({ width }, `${o}/periods`);
    await shot('periods');
    const cta = page.getByRole('link', { name: /Uzavřít listopad/ }).or(page.getByRole('button', { name: /Uzavřít listopad/ }));
    console.log('PERIODS', width, 'cta', await cta.count(), '|', (await page.locator('main').innerText()).replace(/\n+/g, ' · ').slice(0, 400));
    if (await cta.count()) {
      await cta.first().click();
      await page.waitForTimeout(2500);
      await shot('periods-cta-arrival');
      console.log('  url', page.url().replace(/.*\/app\/[^/]+/, ''), 'dialog', await dlg(page).count(), (await dlg(page).count()) ? await boxIn(page, dlg(page)) : '');
    }
    await context.close();
  }
});

// M10 / M12 — phone inbox: header, filters sheet, detail with sticky decisions
await step('inbox', async () => {
  for (const theme of ['light', 'dark']) {
    const { context, page, shot } = await open({ width: 375, theme }, `${o}/exceptions`);
    await shot('inbox');
    const hdr = await page.evaluate(() => { const m = document.querySelector('main'); const l = m?.querySelector('ul, [role=listbox], [role=grid]'); return l ? Math.round(l.getBoundingClientRect().top) : -1; });
    console.log('INBOX', theme, 'list top y=', hdr, JSON.stringify(await measure(page, 375)).slice(0, 500));
    await page.getByRole('button', { name: /Filtry/ }).first().click();
    await page.waitForTimeout(500);
    await shot('inbox-filters');
    console.log('  filters sheet', await boxIn(page, dlg(page)), '|', (await dlg(page).innerText()).replace(/\n+/g, ' · ').slice(0, 300));
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    const row = page.locator('main [role=option], main li').filter({ hasText: 'Kč' }).first();
    await row.click();
    await page.waitForTimeout(1200);
    await shot('inbox-detail');
    await shot('inbox-detail-full', true);
    const sticky = await page.evaluate(() => {
      const bs = [...document.querySelectorAll('main button')].filter((b) => { const r = b.getBoundingClientRect(); return r.bottom <= window.innerHeight && r.top > window.innerHeight - 200 && r.width > 0; });
      return bs.map((b) => `${b.textContent.trim()}(${Math.round(b.getBoundingClientRect().height)}@y${Math.round(b.getBoundingClientRect().top)})`).join(' | ');
    });
    console.log('  url', page.url().replace(/.*\/app\/[^/]+/, ''), 'bottom buttons:', sticky);
    await page.mouse.wheel(0, 1500);
    await page.waitForTimeout(400);
    await shot('inbox-detail-scrolled');
    await context.close();
  }
  // a missing payment on the phone (payment history M6) and a chip
  const { context, page, shot } = await open({ width: 375 }, `${o}/exceptions?kind=missing_payment`);
  await shot('inbox-missing');
  console.log('INBOX missing chip/targets', JSON.stringify(await measure(page, 375)).slice(0, 600));
  await context.close();
});

// M12 — touch targets at 768 (book) and the citation toggles
await step('targets', async () => {
  for (const [path, n, width] of [[`${o}/book`, 'book', 768], [`${o}/book?q=Zzzyx`, 'book-no-results', 768], [`${o}/deadlines`, 'deadlines', 375], [`${o}/deadlines`, 'deadlines', 768], [`${o}/book/${ids.policy}`, 'policy', 375], [`${o}/exceptions?kind=missing_payment`, 'inbox-filtered', 1440]]) {
    const { context, page, shot } = await open({ width }, path);
    await shot(`t-${n}`);
    console.log('TARGETS', n, width, JSON.stringify(await measure(page, width)).slice(0, 700));
    await context.close();
  }
});

// m19 — focus return in the inbox (desktop)
await step('focus', async () => {
  const { context, page } = await open({ width: 1440 }, `${o}/exceptions`);
  await page.locator('body').click({ position: { x: 900, y: 600 } });
  await page.keyboard.press('j');
  await page.keyboard.press('j');
  await page.waitForTimeout(200);
  console.log('FOCUS before ?', await focusInfo(page));
  await page.keyboard.press('?');
  await page.waitForTimeout(400);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  console.log('  after ? Esc', await focusInfo(page));
  await page.keyboard.press('e');
  await page.waitForTimeout(400);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  console.log('  after e Esc', await focusInfo(page));
  await context.close();
});

// M13 — policy form validation
await step('policyform', async () => {
  for (const [width, theme] of [[1440, 'light'], [375, 'light'], [375, 'dark']]) {
    const { context, page, shot } = await open({ width, theme }, `${o}/book/new`);
    await shot('policy-new', true);
    console.log('POLICYFORM', width, 'vehicles field visible:', await page.getByLabel(/Počet vozidel/).count());
    await page.getByLabel('Číslo smlouvy').fill('7399078');
    await page.getByLabel(/Pojistné za rok/).fill('0');
    await page.getByRole('button', { name: 'Uložit smlouvu' }).click({ force: true });
    await page.waitForTimeout(900);
    await shot('policy-invalid');
    await shot('policy-invalid-full', true);
    console.log('  focus after submit:', await focusInfo(page), await page.evaluate(() => document.activeElement?.getAttribute('name')));
    const summary = page.locator('[role=alert]').first();
    if (await summary.count()) console.log('  summary:', (await summary.innerText()).replace(/\n+/g, ' · ').slice(0, 400), '| links:', await summary.locator('a').count());
    await context.close();
  }
});

// m20 — load the inbox repeatedly
await step('reload', async () => {
  const { context, page } = await open({ width: 1440 }, `${o}/exceptions`);
  let errors = 0;
  for (let i = 0; i < 15; i++) {
    await page.goto(`${o}/exceptions`);
    await settle(page, 300);
    if (/Něco se pokazilo/.test(await page.locator('body').innerText())) errors++;
  }
  for (let i = 0; i < 6; i++) {
    await page.getByRole('link', { name: 'Kmen', exact: true }).first().click();
    await page.waitForTimeout(1500);
    if (/Něco se pokazilo/.test(await page.locator('body').innerText())) errors++;
    await page.getByRole('link', { name: 'Výjimky', exact: true }).first().click();
    await page.waitForTimeout(1500);
    if (/Něco se pokazilo/.test(await page.locator('body').innerText())) errors++;
  }
  console.log('RELOAD inbox 15 loads + 12 client navigations, error pages:', errors);
  await context.close();
});

// loading skeletons (RSC responses delayed), incl. the 375 deadlines skeleton
await step('loading', async () => {
  for (const [width, target, link] of [[375, 'deadlines', 'Termíny'], [375, 'book', 'Kmen'], [1440, 'book', 'Kmen'], [1440, 'deadlines', 'Termíny'], [1440, 'exceptions', 'Výjimky']]) {
    const { context, page, shot } = await open({ width }, `${o}/settings/profile`);
    await page.route('**/*', async (route) => {
      if (route.request().headers()['rsc'] === '1') await new Promise((r) => setTimeout(r, 4000));
      await route.continue();
    });
    await page.getByRole('link', { name: link, exact: true }).first().click();
    await page.waitForTimeout(1000);
    await shot(`loading-${target}`);
    console.log('LOADING', target, width, 'docWidth', await page.evaluate(() => document.documentElement.scrollWidth));
    await context.close();
  }
});

// English
await step('english', async () => {
  for (const [name, path] of [['en-overview', o], ['en-deadlines', `${o}/deadlines`], ['en-exceptions', `${o}/exceptions`], ['en-period', `${o}/periods/${ids.periodOpen}`]]) {
    for (const width of [1440, 375]) {
      const { context, page, shot } = await open({ width, locale: 'en' }, path);
      await shot(name);
      console.log('EN', name, width, JSON.stringify(await measure(page, width)).slice(0, 200));
      await context.close();
    }
  }
});

await closeBrowser();
