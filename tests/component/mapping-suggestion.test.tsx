import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, describe, expect, it, vi } from "vitest";

import { isMasked } from "@/features/ai/schemas";
import { buildSuggestRequest, MappingSuggestion } from "@/features/imports/components/mapping-suggestion";
import cs from "@/i18n/messages/cs.json";

/** *Navrhnout mapování* (03 §32): what leaves the browser, and every state of the button. */

const ORG = "00000000-0000-4000-8000-000000000001";
const HEADERS = ["Číslo smlouvy", "Pojistník", "Provize", "Datum"];
const ROWS = [
  ["LP-0012345/2", "Novák Jan", "1 234,50", "4.11.2026"],
  ["LP-0098765/1", "Horáková Jana", "-812,00", "5.11.2026"],
];

afterEach(() => {
  vi.unstubAllGlobals();
});

function renderSuggestion(onSuggested = vi.fn()) {
  render(
    <NextIntlClientProvider locale="cs" messages={cs}>
      <MappingSuggestion orgId={ORG} headers={HEADERS} rows={ROWS} onSuggested={onSuggested} />
    </NextIntlClientProvider>,
  );
  return onSuggested;
}

function respond(body: unknown, status = 200) {
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(Response.json(body, { status }));
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

describe("buildSuggestRequest", () => {
  it("sends headers and masked rows only — no name or policy number leaves the browser (T-AI-02)", () => {
    const request = buildSuggestRequest(ORG, HEADERS, ROWS);
    const sent = JSON.stringify(request);
    for (const secret of ["Novák", "Jan", "Horáková", "0012345", "0098765"]) {
      expect(sent).not.toContain(secret);
    }
    expect(request.rows[0]).toEqual(["AA-9999999/9", "Aaaaa Aaa", "1 234,50", "4.11.2026"]);
    expect(request.rows.flat().every(isMasked)).toBe(true);
    expect(request.headers).toEqual(HEADERS);
  });

  it("sends at most 10 rows and 40 columns", () => {
    const wide = Array.from({ length: 50 }, (_, index) => `H${index}`);
    const request = buildSuggestRequest(ORG, wide, Array.from({ length: 30 }, () => wide));
    expect(request.headers).toHaveLength(40);
    expect(request.rows).toHaveLength(10);
    expect(request.rows[0]).toHaveLength(40);
  });
});

describe("MappingSuggestion", () => {
  it("shows what is sent before anything is sent", async () => {
    const user = userEvent.setup();
    const fetch = respond({ status: "unavailable" });
    renderSuggestion();
    expect(screen.getByText(/Odešle záhlaví a 10 anonymizovaných řádků/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Co se odešle?" }));
    expect(await screen.findByText(/AA-9999999\/9/)).toBeInTheDocument();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("pre-fills the form with the suggestion and says nothing is saved yet", async () => {
    const user = userEvent.setup();
    const suggestion = { columns: [{ index: 0, field: "policyNumber", confidence: "high" }], decimal: ",", dates: "d.m.yyyy", kindSource: "sign" };
    const fetch = respond({ status: "suggested", suggestion });
    const onSuggested = renderSuggestion();
    await user.click(screen.getByRole("button", { name: "Navrhnout mapování" }));
    expect(await screen.findByText(/uloží se až tlačítkem Uložit šablonu/)).toBeInTheDocument();
    expect(onSuggested).toHaveBeenCalledWith(suggestion);
    expect(fetch.mock.calls[0]?.[0]).toBe("/api/ai/suggest-mapping");
    expect(JSON.parse(String(fetch.mock.calls[0]?.[1]?.body))).toEqual(buildSuggestRequest(ORG, HEADERS, ROWS));
  });

  it("says plainly when no suggestion is available (refusal)", async () => {
    const user = userEvent.setup();
    respond({ status: "unavailable" });
    const onSuggested = renderSuggestion();
    await user.click(screen.getByRole("button", { name: "Navrhnout mapování" }));
    expect(await screen.findByText(/Namapujte sloupce ručně — zabere to asi 2 minuty/)).toBeInTheDocument();
    expect(onSuggested).not.toHaveBeenCalled();
  });

  it("offers one retry after a failure, then manual mapping", async () => {
    const user = userEvent.setup();
    respond({ status: "failed" });
    renderSuggestion();
    await user.click(screen.getByRole("button", { name: "Navrhnout mapování" }));
    await user.click(await screen.findByRole("button", { name: "Zkusit znovu" }));
    expect(await screen.findByText(/Namapujte sloupce ručně/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Zkusit znovu" })).toBeNull();
    expect(screen.getByRole("button", { name: "Navrhnout mapování" })).toBeDisabled();
  });

  it("disables the button with an explanation when the monthly budget is used up", async () => {
    const user = userEvent.setup();
    respond({ status: "budget", scope: "month" });
    renderSuggestion();
    await user.click(screen.getByRole("button", { name: "Navrhnout mapování" }));
    expect(await screen.findByText(/Měsíční limit návrhů je vyčerpán. Obnoví se/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Navrhnout mapování" })).toBeDisabled();
  });

  it("treats a rate-limited or broken answer as a failure", async () => {
    const user = userEvent.setup();
    respond({ ok: false, code: "RATE_LIMITED" }, 429);
    renderSuggestion();
    await user.click(screen.getByRole("button", { name: "Navrhnout mapování" }));
    expect(await screen.findByText(/Návrh se nepodařilo získat/)).toBeInTheDocument();
  });
});
