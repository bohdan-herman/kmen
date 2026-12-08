#!/usr/bin/env node
// Design review capture for a milestone: seeds a fictional brokerage through
// the real UI (sign-up, invitations, accept), then screenshots every screen at
// 375 / 768 / 1440 px in light and dark, and measures touch targets, icon
// sizes and horizontal overflow on each.
//
//   npx opennextjs-cloudflare preview --port 3000   # in another terminal
//   node docs/design/tools/review-capture.mjs [outDir]
//
// Output: <outDir>/<screen>-<width>-<theme>.png and <outDir>/measurements.json.
// Default outDir: .screenshots/review (excluded from git). Needs internet for
// Turnstile's siteverify (the widget itself is stubbed, as in the e2e suite).

import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';

const BASE = process.env.BASE_URL ?? 'http://localhost:3000';
const OUT = resolve(process.argv[2] ?? '.screenshots/review');
mkdirSync(OUT, { recursive: true });

const PASSWORD = 'kůň skáče přes 3 ploty';
const run = Math.random().toString(36).slice(2, 6);
const mail = (local, domain = 'javor-partneri.cz') => `${local}.${run}@${domain}`;

const TURNSTILE_STUB = `window.turnstile = (() => {
  const callbacks = new Map();
  const issue = (id) => setTimeout(() => callbacks.get(id)?.("XXXX.DUMMY.TOKEN.XXXX"), 50);
  return {
    render(_el, o) { const id = String(callbacks.size + 1); callbacks.set(id, o.callback); issue(id); return id; },
    reset(id) { issue(id); }, remove(id) { callbacks.delete(id); },
  };
})();`;

const DEVICES = {
  phone: { viewport: { width: 375, height: 812 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
  tablet: { viewport: { width: 768, height: 1024 }, deviceScaleFactor: 1, isMobile: false, hasTouch: true },
  desktop: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, isMobile: false, hasTouch: false },
};

const browser = await chromium.launch();

async function newContext(opts = {}) {
  const context = await browser.newContext({ baseURL: BASE, locale: 'cs-CZ', ...DEVICES.desktop, ...opts });
  await context.route('https://challenges.cloudflare.com/turnstile/**', (route) =>
    route.fulfill({ contentType: 'application/javascript', body: TURNSTILE_STUB }),
  );
  const octet = () => Math.floor(Math.random() * 250) + 1;
  const ip = `198.18.${octet()}.${octet()}`;
  await context.route(`${BASE}/**`, (route) =>
    route.continue({ headers: { ...route.request().headers(), 'cf-connecting-ip': ip } }),
  );
  return context;
}

async function signUp(page, { name, org, email }) {
  await page.goto('/sign-up');
  await page.getByLabel('Jméno a příjmení').fill(name);
  if (org) await page.getByLabel('Název kanceláře').fill(org);
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Heslo', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Vytvořit účet' }).click();
}

async function invite(page, orgId, { role, newAdvisor }) {
  await page.goto(`/app/${orgId}/settings/members`);
  await page.waitForLoadState('networkidle');
  await page.getByRole('button', { name: 'Pozvat' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: /Role/ }).click();
  await page.getByRole('option', { name: role }).click();
  if (newAdvisor) {
    const advisorSelect = dialog.getByRole('button', { name: /Poradce/ }).nth(1);
    if (await advisorSelect.count()) {
      await advisorSelect.click();
      await page.getByRole('option', { name: 'Nový poradce…' }).click();
    }
    await dialog.getByLabel('Jméno poradce').fill(newAdvisor);
  }
  await dialog.getByRole('button', { name: 'Vytvořit odkaz' }).click();
  const link = dialog.getByLabel('Odkaz s pozvánkou');
  await link.waitFor();
  const url = await link.inputValue();
  await page.keyboard.press('Escape');
  return url;
}

async function acceptBySignUp(context, url, person) {
  const page = await context.newPage();
  await page.goto(url);
  await page.getByRole('link', { name: 'Vytvořit účet' }).click();
  await page.getByLabel('Jméno a příjmení').fill(person.name);
  await page.getByLabel('E-mail').fill(person.email);
  await page.getByLabel('Heslo', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Vytvořit účet' }).click();
  await page.getByRole('button', { name: 'Přijmout pozvánku' }).click({ timeout: 30_000 });
  await page.waitForURL(/\/app\/[0-9a-f-]{36}$/, { timeout: 30_000 });
  await page.close();
}

// ---------------------------------------------------------------- seed
console.log('seeding…');
const ownerCtx = await newContext();
const owner = await ownerCtx.newPage();
const ownerEmail = mail('petra.dvorakova');
await signUp(owner, { name: 'Petra Dvořáková', org: 'Javor & Partneři s.r.o.', email: ownerEmail });
await owner.waitForURL(/\/app\/[0-9a-f-]{36}$/, { timeout: 30_000 });
const orgId = new URL(owner.url()).pathname.split('/')[2];

const urlTomas = await invite(owner, orgId, { role: 'Poradce', newAdvisor: 'Tomáš Krejčí' });
const urlLenka = await invite(owner, orgId, { role: 'Manažer' });
const urlJaroslava = await invite(owner, orgId, { role: 'Poradce', newAdvisor: 'Jaroslava Šťastná-Dvořáčková' });
const urlOndrej = await invite(owner, orgId, { role: 'Poradce', newAdvisor: 'Ondřej Svoboda' });

const tomasCtx = await newContext();
await acceptBySignUp(tomasCtx, urlTomas, { name: 'Tomáš Krejčí', email: mail('tomas.krejci') });
const lenkaCtx = await newContext();
await acceptBySignUp(lenkaCtx, urlLenka, { name: 'Lenka Marková', email: mail('lenka.markova') });
const jaroCtx = await newContext();
await acceptBySignUp(jaroCtx, urlJaroslava, {
  name: 'Jaroslava Šťastná-Dvořáčková',
  email: mail('jaroslava.stastna-dvorackova', 'javor-partneri-pojistovaci-makleri.cz'),
});

// A signed-in stranger for the "invitation, signed in" state.
const ondrejCtx = await newContext();
const ondrej = await ondrejCtx.newPage();
await signUp(ondrej, { name: 'Ondřej Svoboda', org: 'Svoboda finance s.r.o.', email: mail('ondrej.svoboda', 'svoboda-finance.cz') });
await ondrej.waitForURL(/\/app\/[0-9a-f-]{36}$/, { timeout: 30_000 });

// A second organisation with a long name for the switcher and titles.
await owner.goto('/app/new');
await owner.getByLabel('Název kanceláře').fill('Šťastný & Ďurovič, nezávislí pojišťovací makléři s.r.o.');
await owner.getByRole('button', { name: 'Založit organizaci' }).click();
await owner.waitForURL((u) => /\/app\/[0-9a-f-]{36}$/.test(u.pathname) && !u.pathname.endsWith(orgId), { timeout: 30_000 });
const orgId2 = new URL(owner.url()).pathname.split('/')[2];

const states = {
  owner: await ownerCtx.storageState(),
  advisor: await tomasCtx.storageState(),
  stranger: await ondrejCtx.storageState(),
};
writeFileSync(join(OUT, 'seed.json'), JSON.stringify({ orgId, orgId2, urlTomas, urlOndrej, ownerEmail, run }, null, 2));
console.log('seeded', { orgId, orgId2 });

// ---------------------------------------------------------------- measure
const MEASURE = () => {
  const out = { overflowX: document.documentElement.scrollWidth > window.innerWidth + 1, small: [], icons: [] };
  const seen = new Set();
  for (const el of document.querySelectorAll('a[href], button, input:not([type=hidden]), select, textarea, [role=button], [role=menuitem], [role=option], [role=tab]')) {
    const r = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    if (r.width === 0 || r.height === 0 || style.visibility === 'hidden' || el.closest('[aria-hidden=true]')) continue;
    const name = (el.getAttribute('aria-label') || el.textContent || el.getAttribute('name') || el.tagName).trim().slice(0, 40);
    const key = `${name}|${Math.round(r.x)}|${Math.round(r.y)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (Math.min(r.width, r.height) < 44) out.small.push({ name, w: Math.round(r.width), h: Math.round(r.height) });
    const svg = el.querySelector('svg');
    if (svg && !el.textContent.trim()) {
      const s = svg.getBoundingClientRect();
      out.icons.push({ name, button: `${Math.round(r.width)}×${Math.round(r.height)}`, icon: `${Math.round(s.width)}×${Math.round(s.height)}` });
    }
  }
  return out;
};

const measurements = {};
async function shot(page, name, device, theme) {
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(350);
  const file = `${name}-${DEVICES[device].viewport.width}-${theme}.png`;
  await page.screenshot({ path: join(OUT, file) });
  if (theme === 'light') measurements[`${name}-${DEVICES[device].viewport.width}`] = await page.evaluate(MEASURE);
}

async function safely(label, fn) {
  try {
    await fn();
  } catch (error) {
    console.warn(`  ! ${label}: ${error.message.split('\n')[0]}`);
  }
}

for (const device of Object.keys(DEVICES)) {
  for (const theme of ['light', 'dark']) {
    console.log(device, theme);
    const opts = { ...DEVICES[device], colorScheme: theme };

    // Signed out
    const outCtx = await newContext(opts);
    const p = await outCtx.newPage();
    await safely('sign-in', async () => { await p.goto('/sign-in'); await shot(p, 'sign-in', device, theme); });
    await safely('sign-in-error', async () => {
      await p.getByLabel('E-mail').fill('petra.dvorakova@javor-partneri.cz');
      await p.getByLabel('Heslo', { exact: true }).fill('spatne-heslo-123');
      await p.getByRole('button', { name: 'Přihlásit se' }).click();
      await p.getByRole('alert').first().waitFor({ timeout: 15_000 });
      await shot(p, 'sign-in-error', device, theme);
    });
    await safely('sign-up', async () => { await p.goto('/sign-up'); await shot(p, 'sign-up', device, theme); });
    await safely('sign-up-typing', async () => {
      await p.getByLabel('Heslo', { exact: true }).fill('kůň skáče');
      await shot(p, 'sign-up-typing', device, theme);
    });
    await safely('sign-up-validation', async () => {
      await p.goto('/sign-up');
      await p.getByLabel('E-mail').fill('petra@');
      await p.getByLabel('Heslo', { exact: true }).fill('kůň');
      await p.getByRole('button', { name: 'Vytvořit účet' }).click();
      await p.waitForTimeout(300);
      await shot(p, 'sign-up-validation', device, theme);
    });
    await safely('invite-signed-out', async () => { await p.goto(urlOndrej); await shot(p, 'invite-signed-out', device, theme); });
    await safely('invite-invalid', async () => { await p.goto('/invite/neplatny-odkaz'); await shot(p, 'invite-invalid', device, theme); });
    await safely('invite-used', async () => { await p.goto(urlTomas); await shot(p, 'invite-used', device, theme); });
    await outCtx.close();

    // Owner
    const oCtx = await newContext({ ...opts, storageState: states.owner });
    const o = await oCtx.newPage();
    await safely('overview-owner', async () => { await o.goto(`/app/${orgId}`); await shot(o, 'overview-owner', device, theme); });
    await safely('org-switcher', async () => {
      await o.getByRole('button', { name: /Přepnout organizaci/ }).filter({ visible: true }).first().click();
      await o.getByRole('menu').waitFor();
      await shot(o, 'org-switcher-open', device, theme);
      await o.keyboard.press('Escape');
    });
    await safely('user-menu', async () => {
      await o.getByRole('menu').waitFor({ state: 'detached' }).catch(() => {});
      await o.getByRole('button', { name: /Uživatelská nabídka/ }).filter({ visible: true }).first().click();
      await o.getByRole('menu').first().waitFor();
      await shot(o, 'user-menu-open', device, theme);
      await o.keyboard.press('Escape');
    });
    await safely('members', async () => { await o.goto(`/app/${orgId}/settings/members`); await shot(o, 'members', device, theme); });
    await safely('invite-dialog', async () => {
      await o.getByRole('button', { name: 'Pozvat' }).click();
      await o.getByRole('dialog').waitFor();
      await shot(o, 'invite-dialog', device, theme);
      await o.keyboard.press('Escape');
    });
    await safely('remove-confirm', async () => {
      await o.getByRole('button', { name: 'Odebrat Tomáš Krejčí' }).filter({ visible: true }).first().click();
      await o.getByRole('alertdialog').waitFor();
      await shot(o, 'remove-confirm', device, theme);
      await o.keyboard.press('Escape');
    });
    await safely('profile', async () => { await o.goto(`/app/${orgId}/settings/profile`); await shot(o, 'profile', device, theme); });
    await safely('organization', async () => { await o.goto(`/app/${orgId}/settings/organization`); await shot(o, 'organization', device, theme); });
    await safely('organization-delete', async () => {
      await o.getByRole('button', { name: 'Smazat organizaci…' }).click();
      const d = o.getByRole('alertdialog');
      await d.getByLabel('Pro potvrzení napište název organizace').fill('Javor');
      await d.getByRole('button', { name: 'Smazat organizaci natrvalo' }).click();
      await o.waitForTimeout(400);
      await shot(o, 'organization-delete-mismatch', device, theme);
      await o.keyboard.press('Escape');
    });
    await safely('new-org', async () => { await o.goto('/app/new'); await shot(o, 'new-organization', device, theme); });
    await safely('404', async () => { await o.goto('/app/3f1c2a9e-6b7d-4c1e-9a55-0d2e8f4b7a10'); await shot(o, 'not-found', device, theme); });
    await safely('org2-overview', async () => { await o.goto(`/app/${orgId2}`); await shot(o, 'overview-long-org-name', device, theme); });
    await safely('org2-link-ready', async () => {
      await o.goto(`/app/${orgId2}/settings/members`);
      await o.getByRole('button', { name: 'Pozvat' }).click();
      const d = o.getByRole('dialog');
      await shot(o, 'invite-dialog-long-org-name', device, theme);
      await d.getByRole('button', { name: 'Vytvořit odkaz' }).click();
      await d.getByLabel('Odkaz s pozvánkou').waitFor();
      await shot(o, 'invite-link-ready', device, theme);
      await o.keyboard.press('Escape');
    });
    await oCtx.close();

    // Advisor
    const aCtx = await newContext({ ...opts, storageState: states.advisor });
    const a = await aCtx.newPage();
    await safely('overview-advisor', async () => { await a.goto(`/app/${orgId}`); await shot(a, 'overview-advisor', device, theme); });
    await safely('advisor-settings', async () => { await a.goto(`/app/${orgId}/settings`); await shot(a, 'settings-advisor', device, theme); });
    await safely('advisor-members', async () => { await a.goto(`/app/${orgId}/settings/members`); await shot(a, 'members-advisor-no-permission', device, theme); });
    await aCtx.close();

    // Signed-in stranger opens a pending invitation
    const sCtx = await newContext({ ...opts, storageState: states.stranger });
    const s = await sCtx.newPage();
    await safely('invite-signed-in', async () => { await s.goto(urlOndrej); await shot(s, 'invite-signed-in', device, theme); });
    await sCtx.close();
  }
}

// English copy at desktop and phone, light.
for (const device of ['desktop', 'phone']) {
  const opts = { ...DEVICES[device], colorScheme: 'light' };
  const ctx = await newContext(opts);
  await ctx.addCookies([{ name: 'kmen-locale', value: 'en', url: BASE }]);
  const p = await ctx.newPage();
  await safely('en sign-in', async () => { await p.goto('/sign-in'); await shot(p, 'en-sign-in', device, 'light'); });
  await ctx.close();
  const octx = await newContext({ ...opts, storageState: states.owner });
  await octx.addCookies([{ name: 'kmen-locale', value: 'en', url: BASE }]);
  const o = await octx.newPage();
  await safely('en members', async () => { await o.goto(`/app/${orgId}/settings/members`); await shot(o, 'en-members', device, 'light'); });
  await safely('en overview', async () => { await o.goto(`/app/${orgId}`); await shot(o, 'en-overview-owner', device, 'light'); });
  await octx.close();
}

writeFileSync(join(OUT, 'measurements.json'), JSON.stringify(measurements, null, 2));
await browser.close();
console.log('done →', OUT);
