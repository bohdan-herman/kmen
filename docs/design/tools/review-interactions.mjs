#!/usr/bin/env node
// Interaction checks for a design review: keyboard focus order and focus-ring
// visibility, dialog focus management and motion (normal and reduced), layout
// shift while pages load, hover colours, and the copy-link feedback.
// Uses the data seeded by review-capture.mjs (reads <outDir>/seed.json and
// signs in with the owner from a fresh client).
//
//   node docs/design/tools/review-interactions.mjs [outDir] [ownerEmail]

import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';

const BASE = process.env.BASE_URL ?? 'http://localhost:3000';
const OUT = resolve(process.argv[2] ?? '.screenshots/review');
const PASSWORD = 'kůň skáče přes 3 ploty';
const seed = JSON.parse(readFileSync(join(OUT, 'seed.json'), 'utf8'));
const ownerEmail = process.argv[3] ?? seed.ownerEmail;
const report = {};

const browser = await chromium.launch();
async function ctx(opts = {}) {
  const context = await browser.newContext({ baseURL: BASE, locale: 'cs-CZ', viewport: { width: 1440, height: 900 }, ...opts });
  const octet = () => Math.floor(Math.random() * 250) + 1;
  const ip = `198.18.${octet()}.${octet()}`;
  await context.route(`${BASE}/**`, (route) => route.continue({ headers: { ...route.request().headers(), 'cf-connecting-ip': ip } }));
  return context;
}

const describeActive = () => {
  const el = document.activeElement;
  if (!el || el === document.body) return { name: 'body' };
  const r = el.getBoundingClientRect();
  const s = getComputedStyle(el);
  return {
    name: (el.getAttribute('aria-label') || el.textContent || el.getAttribute('name') || el.id || el.tagName).trim().slice(0, 40),
    tag: el.tagName.toLowerCase(),
    outline: `${s.outlineStyle} ${s.outlineWidth} ${s.outlineColor} offset ${s.outlineOffset}`,
    box: `${Math.round(r.width)}×${Math.round(r.height)}`,
  };
};

async function tabOrder(page, steps) {
  const order = [];
  for (let i = 0; i < steps; i += 1) {
    await page.keyboard.press('Tab');
    order.push(await page.evaluate(describeActive));
  }
  return order;
}

async function clsDuring(page, url) {
  await page.addInitScript(() => {
    window.__cls = 0;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) if (!entry.hadRecentInput) window.__cls += entry.value;
    }).observe({ type: 'layout-shift', buffered: true });
  });
  await page.goto(url);
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(800);
  return page.evaluate(() => Number(window.__cls.toFixed(4)));
}

// Signed out: sign-in keyboard path
{
  const c = await ctx();
  const p = await c.newPage();
  report.signInCls = await clsDuring(p, '/sign-in');
  report.signInInitialFocus = await p.evaluate(describeActive);
  report.signInTabOrder = await tabOrder(p, 8);
  await p.goto('/sign-in');
  await p.keyboard.press('Tab');
  await p.keyboard.press('Tab');
  await p.keyboard.press('Tab');
  await p.screenshot({ path: join(OUT, 'focus-sign-in-1440-light.png') });
  await c.close();
}

// Owner session
const c = await ctx();
const p = await c.newPage();
await p.goto('/sign-in');
await p.getByLabel('E-mail').fill(ownerEmail);
await p.getByLabel('Heslo', { exact: true }).fill(PASSWORD);
await p.getByRole('button', { name: 'Přihlásit se' }).click();
await p.waitForURL(/\/app\//, { timeout: 30_000 });

report.overviewCls = await clsDuring(p, `/app/${seed.orgId}`);
report.overviewTabOrder = await tabOrder(p, 8);
await p.goto(`/app/${seed.orgId}`);
await p.keyboard.press('Tab');
report.firstTabStop = await p.evaluate(describeActive);
await p.screenshot({ path: join(OUT, 'focus-first-stop-1440-light.png') });

report.membersCls = await clsDuring(p, `/app/${seed.orgId}/settings/members`);
report.membersTabOrder = await tabOrder(p, 14);

// Dialog: focus in, motion, Esc, focus back.
await p.goto(`/app/${seed.orgId}/settings/members`);
await p.waitForLoadState('networkidle');
const trigger = p.getByRole('button', { name: 'Pozvat' });
await trigger.focus();
await p.keyboard.press('Enter');
await p.waitForTimeout(20);
report.dialogEnteringStyle = await p.evaluate(() => {
  const modal = document.querySelector('[role=dialog]')?.parentElement;
  const overlay = modal?.parentElement;
  const sm = modal && getComputedStyle(modal);
  const so = overlay && getComputedStyle(overlay);
  return { modal: sm && { translate: sm.translate, transform: sm.transform, opacity: sm.opacity, transition: `${sm.transitionProperty} ${sm.transitionDuration} ${sm.transitionTimingFunction}` }, overlay: so && { opacity: so.opacity, transition: `${so.transitionProperty} ${so.transitionDuration}` } };
});
await p.waitForTimeout(400);
report.dialogFocus = await p.evaluate(describeActive);
await p.keyboard.press('Tab');
report.dialogTab1 = await p.evaluate(describeActive);
await p.screenshot({ path: join(OUT, 'focus-dialog-1440-light.png') });
await p.keyboard.press('Escape');
await p.waitForTimeout(300);
report.focusAfterEsc = await p.evaluate(describeActive);

// Hover on primary
const box = await trigger.boundingBox();
await p.mouse.move(box.x + 10, box.y + 10);
await p.waitForTimeout(200);
report.primaryHoverBg = await trigger.evaluate((el) => getComputedStyle(el).backgroundColor);
await p.mouse.move(0, 0);
await p.waitForTimeout(200);
report.primaryBg = await trigger.evaluate((el) => getComputedStyle(el).backgroundColor);

// Copy link feedback in the long-name org.
await c.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: BASE });
await p.goto(`/app/${seed.orgId2}/settings/members`);
await p.getByRole('button', { name: 'Pozvat' }).click();
await p.getByRole('dialog').getByRole('button', { name: 'Vytvořit odkaz' }).click();
await p.getByLabel('Odkaz s pozvánkou').waitFor();
report.linkReadyFocus = await p.evaluate(describeActive);
await p.getByRole('button', { name: 'Kopírovat odkaz' }).click();
await p.waitForTimeout(300);
await p.screenshot({ path: join(OUT, 'invite-link-copied-1440-light.png') });
report.clipboard = (await p.evaluate(() => navigator.clipboard.readText())).replace(/[A-Za-z0-9_-]{43}$/, '<token>');
await p.keyboard.press('Escape');

// Role select keyboard: open with keyboard and look at the list.
await p.goto(`/app/${seed.orgId}/settings/members`);
await p.waitForLoadState('networkidle');
const roleTrigger = p.getByRole('button', { name: /Role pro Tomáš Krejčí/ }).filter({ visible: true });
await roleTrigger.focus();
await p.keyboard.press('Enter');
await p.waitForTimeout(250);
await p.screenshot({ path: join(OUT, 'role-select-open-1440-light.png') });
report.roleOptions = await p.getByRole('option').allTextContents();
await p.keyboard.press('Escape');

// Reduced motion: the dialog should only fade.
const r = await ctx({ reducedMotion: 'reduce' });
const rp = await r.newPage();
await r.addCookies(await c.cookies());
await rp.goto(`/app/${seed.orgId}/settings/members`);
await rp.waitForLoadState('networkidle');
await rp.getByRole('button', { name: 'Pozvat' }).click();
await rp.waitForTimeout(20);
report.reducedMotionDialog = await rp.evaluate(() => {
  const modal = document.querySelector('[role=dialog]')?.parentElement;
  const s = modal && getComputedStyle(modal);
  return s && { translate: s.translate, transform: s.transform, shiftVar: getComputedStyle(document.documentElement).getPropertyValue('--k-shift-md') };
});

// Phone: coarse pointer and control heights
const ph = await ctx({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
await ph.addCookies(await c.cookies());
const pp = await ph.newPage();
await pp.goto(`/app/${seed.orgId}/settings/members`);
await pp.waitForLoadState('networkidle');
report.phone = await pp.evaluate(() => ({
  coarse: matchMedia('(pointer: coarse)').matches,
  controlSm: getComputedStyle(document.documentElement).getPropertyValue('--k-control-sm'),
  controlMd: getComputedStyle(document.documentElement).getPropertyValue('--k-control-md'),
}));
await pp.getByRole('button', { name: 'Pozvat' }).click();
await pp.waitForTimeout(400);
report.phoneSheet = await pp.evaluate(() => {
  const modal = document.querySelector('[role=dialog]')?.parentElement;
  const r = modal.getBoundingClientRect();
  return { top: Math.round(r.top), bottom: Math.round(r.bottom), height: Math.round(r.height), vh: innerHeight };
});

writeFileSync(join(OUT, 'interactions.json'), JSON.stringify(report, null, 2));
await browser.close();
console.log(JSON.stringify(report, null, 2));
