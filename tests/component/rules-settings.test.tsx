import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";

import { RulesSettings } from "@/features/matching/components/rules-settings";
import messages from "@/i18n/messages/cs.json";

const ORG = "00000000-0000-4000-8000-000000000001";
const INSURERS = [
  {
    insurerId: "00000000-0000-4000-8000-0000000000a1",
    shortCode: "LIP",
    name: "Lipová pojišťovna, a.s.",
    rulesVersion: 4,
    numberExample: "LP-0012345",
    rules: [
      { ruleId: "00000000-0000-4000-8000-0000000000b1", position: 1, op: "strip_prefix" as const, arg: "LP-", active: true },
      { ruleId: "00000000-0000-4000-8000-0000000000b2", position: 2, op: "remove_chars" as const, arg: "/", active: true },
    ],
  },
];

type Outcome = { ok: true; value: { rulesVersion: number } } | { ok: false; code: string };
const saved = (): Promise<Outcome> => Promise.resolve({ ok: true, value: { rulesVersion: 5 } });

function renderRules(move = vi.fn(saved), setActive = vi.fn(saved)) {
  render(
    <NextIntlClientProvider locale="cs" messages={messages}>
      <RulesSettings orgId={ORG} insurers={INSURERS} move={move} setActive={setActive} />
    </NextIntlClientProvider>,
  );
  return { move, setActive };
}

describe("RulesSettings", () => {
  it("lists rules in plain words and in order", () => {
    renderRules();
    const items = screen.getAllByRole("listitem");
    expect(items[0]).toHaveTextContent("odstranit předponu „LP-“");
    expect(items[1]).toHaveTextContent("odstranit znaky „/“");
    expect(screen.getByRole("button", { name: "Posunout výš: odstranit předponu „LP-“" })).toBeDisabled();
  });

  it("shows the key a raw number gets with the active rules", async () => {
    renderRules();
    expect(screen.getByRole("textbox", { name: "Vyzkoušet číslo smlouvy" })).toHaveAttribute("placeholder", "LP-0012345");
    await userEvent.type(screen.getByRole("textbox", { name: "Vyzkoušet číslo smlouvy" }), "LP-0012/345");
    const result = screen.getByText((_, element) => element?.tagName === "P" && element.textContent === "LP-0012/345 → 12345");
    expect(result).toBeVisible();
    // Mono only for the numbers (M9 review m23).
    expect(result).not.toHaveClass("font-mono");
    expect(within(result).getByText("12345")).toHaveClass("font-mono");
  });

  it("moves a rule with a button and tells the server", async () => {
    const { move } = renderRules();
    await userEvent.click(screen.getByRole("button", { name: "Posunout níž: odstranit předponu „LP-“" }));
    expect(move).toHaveBeenCalledWith({ orgId: ORG, ruleId: "00000000-0000-4000-8000-0000000000b1", direction: "down" });
  });

  it("rolls back and explains when the server refuses", async () => {
    const setActive = vi.fn((): Promise<Outcome> => Promise.resolve({ ok: false, code: "CONFLICT" }));
    renderRules(undefined, setActive);
    await userEvent.click(screen.getAllByRole("button", { name: "Vypnout" })[0] as HTMLElement);
    expect(await screen.findByRole("alert")).toHaveTextContent("Změnu se nepodařilo uložit.");
    expect(screen.getAllByRole("button", { name: "Vypnout" })).toHaveLength(2);
  });
});
