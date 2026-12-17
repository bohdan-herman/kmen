// Shared helpers for the M9 design review captures (all screens, M1–M8).
// Signs in through the real UI, keeps one storage state per account, and
// captures a screen at 375 / 768 / 1440 px in light and dark with the
// measurements the review needs (touch targets, overflow, CLS).

import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';

export const BASE = process.env.BASE_URL ?? 'http://localhost:3002';
export const OUT = resolve(process.env.OUT_DIR ?? '.screenshots/m9-review');
export const STATE = resolve(OUT, '_state');
mkdirSync(STATE, { recursive: true });

export const TURNSTILE_STUB = `window.turnstile = (() => {
  const callbacks = new Map();
  const issue = (id) => setTimeout(() => callbacks.get(id)?.("XXXX.DUMMY.TOKEN.XXXX"), 50);
  return {
    render(_el, o) { const id = String(callbacks.size + 1); callbacks.set(id, o.callback); issue(id); return id; },
    reset(id) { issue(id); }, remove(id) { callbacks.delete(id); },
  };
})();`;

export const DEVICES = {
  375: { viewport: { width: 375, height: 812 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
  768: { viewport: { width: 768, height: 1024 }, deviceScaleFactor: 1, isMobile: false, hasTouch: true },
  1440: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, isMobile: false, hasTouch: false },
};

let browser;
export async function getBrowser() {
  browser ??= await chromium.launch();
  return browser;
}
export async function closeBrowser() {
  await browser?.close();
}

const ipFor = new Map();
export async function newContext({ width = 1440, theme = 'light', account, locale = 'cs', reducedMotion, extra = {} } = {}) {
  const b = await getBrowser();
  const statePath = account ? join(STATE, `${account}.json`) : undefined;
  const context = await b.newContext({
    baseURL: BASE,
    locale: locale === 'en' ? 'en-GB' : 'cs-CZ',
    timezoneId: 'Europe/Prague',
    colorScheme: theme,
    reducedMotion: reducedMotion ?? 'no-preference',
    ...DEVICES[width],
    ...(statePath && existsSync(statePath) ? { storageState: statePath } : {}),
    ...extra,
  });
  await context.addCookies([{ name: 'kmen-locale', value: locale, url: BASE }]);
  await context.route('https://challenges.cloudflare.com/turnstile/**', (route) =>
    route.fulfill({ contentType: 'application/javascript', body: TURNSTILE_STUB }),
  );
  const key = account ?? 'anon';
  if (!ipFor.has(key)) {
    const o = () => Math.floor(Math.random() * 250) + 1;
    ipFor.set(key, `198.18.${o()}.${o()}`);
  }
  const ip = ipFor.get(key);
  await context.route(`${BASE}/**`, (route) =>
    route.continue({ headers: { ...route.request().headers(), 'cf-connecting-ip': ip } }),
  );
  return context;
}

export async function saveState(context, account) {
  await context.storageState({ path: join(STATE, `${account}.json`) });
}

export function readMeta() {
  const p = join(STATE, 'meta.json');
  return existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : {};
}
export function writeMeta(meta) {
  writeFileSync(join(STATE, 'meta.json'), JSON.stringify({ ...readMeta(), ...meta }, null, 2));
}

/** Measures what the review checks on every capture. */
export async function measure(page, width) {
  return page.evaluate((w) => {
    const coarse = w < 1280;
    const small = [];
    for (const el of document.querySelectorAll('a[href], button, input:not([type=hidden]), select, [role=button], [role=tab], [role=checkbox], summary, textarea')) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      const style = getComputedStyle(el);
      if (style.visibility === 'hidden') continue;
      if (el.closest('[aria-hidden=true]')) continue;
      const min = coarse ? 44 : 24;
      // inline links inside text are exempt (WCAG 2.5.8 inline exception)
      const inline = el.tagName === 'A' && style.display === 'inline';
      if (!inline && (r.height < min - 0.5 || r.width < 24)) {
        small.push({ tag: el.tagName.toLowerCase(), name: (el.getAttribute('aria-label') || el.textContent || el.getAttribute('name') || '').trim().slice(0, 40), w: Math.round(r.width), h: Math.round(r.height) });
      }
    }
    const overflowX = document.documentElement.scrollWidth > window.innerWidth + 1;
    return { overflowX, scrollWidth: document.documentElement.scrollWidth, small: small.slice(0, 40), smallCount: small.length };
  }, width);
}

export async function settle(page, ms = 400) {
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.waitForTimeout(ms);
}

const results = [];
export function record(entry) {
  results.push(entry);
}
export function flush(name = 'measurements') {
  const p = join(OUT, `${name}.json`);
  const prev = existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : [];
  writeFileSync(p, JSON.stringify([...prev.filter((x) => !results.some((r) => r.file === x.file)), ...results], null, 2));
}

/** Screenshot one state; `prepare(page)` gets the page to the state. */
export async function shoot({ name, path, account, widths = [375, 768, 1440], themes = ['light', 'dark'], locale = 'cs', prepare, fullPage = false, extra }) {
  for (const width of widths) {
    for (const theme of themes) {
      const context = await newContext({ width, theme, account, locale, extra });
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(String(e.message).slice(0, 200)));
      try {
        if (path) {
          await page.goto(path, { waitUntil: 'domcontentloaded' });
          await settle(page);
        }
        if (prepare) await prepare(page, { width, theme });
        const file = `${name}-${width}-${theme}${locale === 'en' ? '-en' : ''}.png`;
        await page.screenshot({ path: join(OUT, file), fullPage });
        const m = await measure(page, width);
        record({ file, url: page.url().replace(BASE, ''), errors, ...m });
        console.log(`${file}  overflow=${m.overflowX} small=${m.smallCount}${errors.length ? ' ERR ' + errors[0] : ''}`);
      } catch (e) {
        console.log(`FAIL ${name}-${width}-${theme}: ${String(e.message).split('\n')[0]}`);
      } finally {
        await context.close();
      }
    }
  }
}
