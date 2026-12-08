import { readFileSync } from "node:fs";

import AxeBuilder from "@axe-core/playwright";
import { test as base, expect, type Page } from "@playwright/test";
import { parse } from "dotenv";

/** WCAG 2.2 AA, as required by US-90. */
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

interface PageProblems {
  /** CSP violations, console errors and failed subresources seen while the test ran. */
  problems: string[];
}

export const test = base.extend<PageProblems>({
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

export async function expectAccessible(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  expect(results.violations.map((violation) => `${violation.id}: ${violation.help}`)).toEqual([]);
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
