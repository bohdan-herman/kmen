import { ensureDemo } from "./demo-accounts";
import { asDistinctClient, devVar, expect, expectAccessible, test } from "./fixtures";

/**
 * The shared demo from the sign-in page (US-03, 04-screens §1): one click per
 * account, no password typed, the shell marks the demo. The demo's brokerage
 * itself is seeded by the nightly job, which this journey does not wait for.
 */

test.beforeAll(async () => {
  await ensureDemo(devVar("DEMO_ACCOUNT_PASSWORD"));
});

test.beforeEach(async ({ page, baseURL }) => {
  await asDistinctClient(page, baseURL);
});

test.describe("with Cloudflare's real Turnstile widget", () => {
  // The demo buttons carry the widget: its challenge frame must pass the sign-in page's CSP
  // (the stub renders no frame, so only the real widget catches a `frame-src` that blocks it).
  test.use({ realTurnstile: true });

  test("enters the shared demo as the manager from the sign-in page", async ({ page, problems }) => {
    await page.goto("/sign-in");
    await expect(page.getByRole("heading", { name: "Vyzkoušejte ukázku" })).toBeVisible();
    await expect(page.getByText("Sdílená data, každou noc se obnoví.")).toBeVisible();
    await expectAccessible(page);

    await page.getByRole("button", { name: "Vstoupit jako manažerka" }).click();
    await expect(page).toHaveURL(/\/app\/[0-9a-f-]{36}$/, { timeout: 30_000 });
    await expect(page.getByText("Sdílená ukázka — data se každou noc obnoví.")).toBeVisible();
    expect(problems).toEqual([]);
  });
});

test("enters the shared demo as the advisor and sees the advisor's overview", async ({ page, problems }) => {
  await page.goto("/sign-in");
  await page.getByRole("button", { name: "Vstoupit jako poradce" }).click();
  await expect(page).toHaveURL(/\/app\/[0-9a-f-]{36}$/, { timeout: 30_000 });
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByText("Sdílená ukázka — data se každou noc obnoví.")).toBeVisible();
  expect(problems).toEqual([]);
});

test("refuses a cross-site post to the demo sign-in", async ({ request }) => {
  const response = await request.post("/api/demo/sign-in", { form: { account: "manager" }, headers: { origin: "https://evil.test" }, maxRedirects: 0 });
  expect(response.status()).toBe(403);
  expect(response.headers()["set-cookie"]).toBeUndefined();
});
