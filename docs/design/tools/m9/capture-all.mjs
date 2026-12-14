#!/usr/bin/env node
// Every screen of M1–M8 at 375 / 768 / 1440 px, light and dark, for the
// demo manager, the demo advisor and signed-out visitors. Read-only: run it
// after the demo import (import.mjs) and before any triage.
//
//   OUT_DIR=… IDS='{"policy":"…","client":"…","periodOpen":"…","periodClosed":"…","import":"…"}' node capture-all.mjs [filter]
import { shoot, readMeta, closeBrowser, flush, settle } from './lib.mjs';

const { orgId } = readMeta();
const ids = JSON.parse(process.env.IDS ?? '{}');
const filter = process.argv[2] ? new RegExp(process.argv[2]) : null;
const o = `/app/${orgId}`;

const openFirstMissing = async (page) => {
  const row = page.getByText('Chybějící platby').first();
  await row.scrollIntoViewIfNeeded();
  const item = page.locator('[role=option], [role=row], li').filter({ hasText: 'Kučerová' }).first();
  if (await item.count()) await item.click();
  else await row.click();
  await settle(page, 600);
};

const screens = [
  // signed out
  { name: 'sign-in', path: '/sign-in' },
  { name: 'sign-up', path: '/sign-up' },
  { name: 'reset-password', path: '/reset-password' },
  { name: 'invite-no-token', path: '/invite' },
  { name: 'not-found-anon', path: '/nothing-here' },
  // manager
  { name: 'overview', account: 'manager', path: o },
  { name: 'statements', account: 'manager', path: `${o}/statements` },
  { name: 'import-workbench-empty', account: 'manager', path: `${o}/statements/import` },
  { name: 'import-lines', account: 'manager', path: `${o}/statements/imports/${ids.import}` },
  { name: 'exceptions', account: 'manager', path: `${o}/exceptions` },
  { name: 'exceptions-missing-detail', account: 'manager', path: `${o}/exceptions?kind=missing_payment`, prepare: openFirstMissing },
  { name: 'exceptions-no-results', account: 'manager', path: `${o}/exceptions?q=Zzzyx` },
  { name: 'book', account: 'manager', path: `${o}/book` },
  { name: 'book-no-results', account: 'manager', path: `${o}/book?q=Zzzyx` },
  { name: 'policy', account: 'manager', path: `${o}/book/${ids.policy}` },
  { name: 'policy-edit', account: 'manager', path: `${o}/book/${ids.policy}/edit`, fullPage: true },
  { name: 'policy-new', account: 'manager', path: `${o}/book/new`, fullPage: true },
  { name: 'clients', account: 'manager', path: `${o}/clients` },
  { name: 'clients-typo', account: 'manager', path: `${o}/clients?q=Dvorakova` },
  { name: 'client', account: 'manager', path: `${o}/clients/${ids.client}` },
  { name: 'deadlines', account: 'manager', path: `${o}/deadlines` },
  { name: 'periods', account: 'manager', path: `${o}/periods` },
  { name: 'period-open', account: 'manager', path: `${o}/periods/${ids.periodOpen}` },
  { name: 'period-closed', account: 'manager', path: `${o}/periods/${ids.periodClosed}` },
  { name: 'settings', account: 'manager', path: `${o}/settings` },
  { name: 'settings-members', account: 'manager', path: `${o}/settings/members` },
  { name: 'settings-insurers', account: 'manager', path: `${o}/settings/insurers` },
  { name: 'settings-rules', account: 'manager', path: `${o}/settings/rules` },
  { name: 'settings-splits', account: 'manager', path: `${o}/settings/splits` },
  { name: 'settings-organization', account: 'manager', path: `${o}/settings/organization` },
  { name: 'settings-profile', account: 'manager', path: `${o}/settings/profile` },
  { name: 'not-found-app', account: 'manager', path: `${o}/book/00000000-0000-7000-8000-000000000000` },
  // advisor
  { name: 'adv-overview', account: 'advisor', path: o },
  { name: 'adv-exceptions', account: 'advisor', path: `${o}/exceptions` },
  { name: 'adv-book', account: 'advisor', path: `${o}/book` },
  { name: 'adv-deadlines', account: 'advisor', path: `${o}/deadlines?mine=1` },
  { name: 'adv-payouts', account: 'advisor', path: `${o}/payouts` },
  { name: 'adv-settings', account: 'advisor', path: `${o}/settings` },
  { name: 'adv-statements-404', account: 'advisor', path: `${o}/statements` },
];

for (const s of screens) {
  if (filter && !filter.test(s.name)) continue;
  await shoot({ ...s, widths: s.widths ?? [375, 768, 1440], themes: s.themes ?? ['light', 'dark'] });
}
flush();
await closeBrowser();
