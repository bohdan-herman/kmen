import { readFileSync } from "node:fs";

import AxeBuilder from "@axe-core/playwright";
import { type Browser, test as base, type BrowserContext, expect, type Page } from "@playwright/test";
import { parse } from "dotenv";

/** WCAG 2.2 AA, as required by US-90. */
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

interface PageProblems {
  /** CSP violations, console errors and failed subresources seen while the test ran. */
  problems: string[];
  /** Load Cloudflare's real Turnstile widget instead of the stub (option). */
  realTurnstile: boolean;
  /** Installs the Turnstile stub on the test's context unless `realTurnstile` (automatic). */
  turnstile: void;
}

/**
 * Stands in for Cloudflare's widget script: hands out the dummy token that
 * Cloudflare's test secret key accepts, so journeys do not depend on loading
 * the widget from the internet. The server still verifies the token with the
 * real siteverify. One test per run keeps the real widget (`realTurnstile`).
 */
const TURNSTILE_STUB = `window.turnstile = (() => {
  const callbacks = new Map();
  const issue = (id) => setTimeout(() => callbacks.get(id)?.("XXXX.DUMMY.TOKEN.XXXX"), 50);
  return {
    render(_el, options) { const id = String(callbacks.size + 1); callbacks.set(id, options.callback); issue(id); return id; },
    reset(id) { issue(id); },
    remove(id) { callbacks.delete(id); },
  };
})();`;

export async function stubTurnstile(context: BrowserContext): Promise<void> {
  await context.route("https://challenges.cloudflare.com/turnstile/**", (route) =>
    route.fulfill({ contentType: "application/javascript", body: TURNSTILE_STUB }),
  );
}

export const test = base.extend<PageProblems>({
  realTurnstile: [false, { option: true }],
  turnstile: [
    async ({ context, realTurnstile }, provide) => {
      if (!realTurnstile) {
        await stubTurnstile(context);
      }
      await provide();
    },
    { auto: true },
  ],
  problems: async ({ page }, provide) => {
    const problems: string[] = [];
    page.on("console", (message) => {
      // Failed loads are reported below with their URL; the document's own
      // status (a 404 page) is asserted by the test itself.
      if (message.type() === "error" && !message.text().startsWith("Failed to load resource")) {
        problems.push(`console: ${message.text()}`);
      }
    });
    page.on("response", (response) => {
      const isDocument = response.request().isNavigationRequest() && response.request().frame() === page.mainFrame();
      if (response.status() >= 400 && !isDocument) {
        problems.push(`response: ${response.status()} ${response.url()}`);
      }
    });
    page.on("pageerror", (error) => problems.push(`pageerror: ${error.message}`));
    await page.exposeFunction("__reportCspViolation", (directive: string, blocked: string) => {
      problems.push(`csp: ${directive} blocked ${blocked}`);
    });
    await page.addInitScript(() => {
      document.addEventListener("securitypolicyviolation", (event) => {
        const report = (window as unknown as { __reportCspViolation: (d: string, b: string) => void }).__reportCspViolation;
        report(event.effectiveDirective, event.blockedURI);
      });
    });
    await provide(problems);
  },
});

export { expect };

/**
 * Waits for overlays to finish entering (React Aria marks them with
 * data-entering / data-exiting until their transition starts) and for every
 * finite animation or transition, so axe measures the final colours.
 */
export async function settled(page: Page): Promise<void> {
  await expect(page.locator("[data-entering], [data-exiting]")).toHaveCount(0);
  // Two frames: a transition started by the last style change is now running and listed.
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((animation) => animation.effect?.getComputedTiming().iterations !== Number.POSITIVE_INFINITY)
        .map((animation) => animation.finished.catch(() => undefined)),
    ),
  );
}

export async function expectAccessible(page: Page): Promise<void> {
  await settled(page);
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  expect(
    results.violations.map(
      (violation) => `${violation.id}: ${violation.help} — ${violation.nodes.map((node) => node.target.join(" ")).join(", ")}`,
    ),
  ).toEqual([]);
}

/**
 * A value from `.dev.vars`, the local Worker's variables and secrets (CI writes
 * the file before the e2e job). Throws when it is missing, so a test never
 * silently skips its subject.
 */
export function devVar(name: string): string {
  const value = parse(readFileSync(".dev.vars"))[name];
  if (value === undefined || value === "") {
    throw new Error(`${name} is not set in .dev.vars`);
  }
  return value;
}

/**
 * Gives the page its own client IP for the per-IP auth limits, as Cloudflare
 * would set `cf-connecting-ip` for a distinct visitor. Only requests to the app
 * get it — a custom header on Cloudflare's Turnstile requests would break
 * them. Locally the header passes through workerd; in production Cloudflare
 * overwrites it.
 */
export async function asDistinctClient(page: Page, baseURL: string | undefined): Promise<void> {
  const octet = () => Math.floor(Math.random() * 250) + 1;
  const ip = `198.18.${octet()}.${octet()}`;
  await page.route(`${baseURL ?? "http://localhost:3000"}/**`, (route) =>
    route.continue({ headers: { ...route.request().headers(), "cf-connecting-ip": ip } }),
  );
}

export const PASSWORD = "kůň skáče přes 3 ploty";

export function uniqueEmail(label: string): string {
  return `${label}-${crypto.randomUUID()}@example.com`;
}

/** Signs up through the real form (Turnstile test keys) and returns the new organisation's id. */
export async function signUp(page: Page, input: { name: string; org: string; email: string }): Promise<string> {
  await page.goto("/sign-up");
  await page.getByLabel("Jméno a příjmení").fill(input.name);
  await page.getByLabel("Název organizace").fill(input.org);
  await page.getByLabel("E-mail").fill(input.email);
  await page.getByLabel("Heslo", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Vytvořit účet" }).click();
  await page.waitForURL(/\/app\/[0-9a-f-]{36}$/, { timeout: 30_000 });
  return new URL(page.url()).pathname.split("/")[2] ?? "";
}

/** A second, independent visitor (own cookies, own client IP), with the same device profile. */
export async function otherVisitor(browser: Browser, page: Page, baseURL: string | undefined): Promise<Page> {
  const viewport = page.viewportSize();
  const context = await browser.newContext({ baseURL, viewport, isMobile: viewport !== null && viewport.width < 768, hasTouch: viewport !== null && viewport.width < 768 });
  await stubTurnstile(context);
  const visitor = await context.newPage();
  await asDistinctClient(visitor, baseURL);
  return visitor;
}

/**
 * Opens a shell destination the way the user would: its visible link, or on a
 * manager's phone through the *Více* sheet of the tab bar (03 §25.3).
 */
export async function openSection(page: Page, name: string): Promise<void> {
  const link = page.getByRole("link", { name, exact: true }).filter({ visible: true }).first();
  if ((await link.count()) === 0) {
    await page.getByRole("button", { name: "Více" }).click();
  }
  await link.click();
}

/** Owner creates an advisor invitation for a new advisor identity and returns the link. */
export async function inviteAdvisor(page: Page, orgId: string, advisorName: string): Promise<string> {
  await page.goto(`/app/${orgId}/settings/members`);
  await page.getByRole("button", { name: "Pozvat" }).click();
  const dialog = page.getByRole("dialog", { name: "Nová pozvánka" });
  // Advisor is the default role (04 §11.1).
  await dialog.getByLabel("Jméno poradce").fill(advisorName);
  await dialog.getByRole("button", { name: "Vytvořit odkaz" }).click();
  const ready = page.getByRole("dialog", { name: "Odkaz je připravený" });
  const link = ready.getByTestId("invite-link");
  await expect(link).toHaveText(/\/invite#[A-Za-z0-9_-]{43}$/);
  await expect(ready.getByRole("button", { name: "Kopírovat odkaz" })).toBeFocused();
  await expect(ready.getByText("Odkaz platí 7 dní a jde použít jednou.", { exact: false })).toBeVisible();
  return (await link.textContent()) ?? "";
}
