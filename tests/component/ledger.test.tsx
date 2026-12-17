import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import { AdjustmentDialog } from "@/features/ledger/components/adjustment-dialog";
import { ClosePeriod, type ClosePeriodProps } from "@/features/ledger/components/close-period";
import { LedgerToasts } from "@/features/ledger/components/ledger-toasts";
import { SplitsSettings } from "@/features/ledger/components/splits-settings";
import type { ClosedPeriodDto } from "@/features/ledger/server/close";
import type { Result } from "@/server/errors";
import messages from "@/i18n/messages/cs.json";

/**
 * The ledger's interactive parts (04-screens §9.2, roadmap M6.2): the close
 * confirmation with its write-off choice and its failure states, the
 * adjustment form's validation, and the splits form.
 */

const ORG = "00000000-0000-4000-8000-000000000001";
const PERIOD = "00000000-0000-4000-8000-0000000000d1";
const ADVISOR_A = "00000000-0000-4000-8000-0000000000a1";
const ADVISOR_B = "00000000-0000-4000-8000-0000000000b1";
const SNAPSHOT = "00000000-0000-4000-8000-0000000000c1";

function wrap(children: ReactNode) {
  return (
    <NextIntlClientProvider locale="cs" messages={messages} timeZone="Europe/Prague">
      {children}
      <LedgerToasts />
    </NextIntlClientProvider>
  );
}

function closeProps(overrides: Partial<ClosePeriodProps> = {}): ClosePeriodProps {
  return {
    orgId: ORG,
    periodId: PERIOD,
    version: 4,
    month: "2026-11",
    advisorCount: 4,
    payoutsMinor: 48_621_400,
    openExceptions: 0,
    openExceptionsMinor: 0,
    inboxHref: `/app/${ORG}/exceptions?period=2026-11`,
    canClose: true,
    close: vi.fn<(input: unknown) => Promise<Result<ClosedPeriodDto>>>().mockResolvedValue({ ok: true, value: { periodId: PERIOD, version: 5, advisors: 4, writtenOff: 0 } }),
    ...overrides,
  };
}

// Months and money carry non-breaking spaces (02-design-system), which
// accessible names keep: names with them are matched as `\s`.
describe("ClosePeriod", () => {
  it("restates the totals, closes with the version it was rendered with and confirms without undo", async () => {
    const user = userEvent.setup();
    const props = closeProps();
    render(wrap(<ClosePeriod {...props} />));
    await user.click(screen.getByRole("button", { name: "Uzavřít období" }));
    const dialog = screen.getByRole("alertdialog", { name: /^Uzavřít listopad\s2026\?$/ });
    expect(dialog).toHaveTextContent("Uložíte výplaty 4 poradců v celkové výši 486 214,00 Kč.");
    await user.click(screen.getByRole("button", { name: /^Uzavřít listopad\s2026$/ }));
    expect(props.close).toHaveBeenCalledWith({ orgId: ORG, periodId: PERIOD, expectedVersion: 4, writeOffOpen: false });
    expect(await screen.findByText("Listopad 2026 uzavřen. Výplaty uloženy.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Zpět|Vrátit/ })).toBeNull();
    // The toast is an alertdialog too: wait for the confirmation by its name.
    await waitFor(() => expect(screen.queryByRole("alertdialog", { name: /^Uzavřít listopad\s2026\?$/ })).toBeNull());
  });

  it("opens at once when the periods list sent the user to close (and only if closing is possible)", () => {
    const { unmount } = render(wrap(<ClosePeriod {...closeProps({ initiallyOpen: true })} />));
    const dialog = screen.getByRole("alertdialog", { name: /^Uzavřít listopad\s2026\?$/ });
    // The icon button closes, the footer button cancels: two distinct names (03 §12).
    expect(within(dialog).getAllByRole("button", { name: "Zrušit" })).toHaveLength(1);
    expect(within(dialog).getByRole("button", { name: "Zavřít" })).toBeInTheDocument();
    unmount();
    render(wrap(<ClosePeriod {...closeProps({ initiallyOpen: true, canClose: false })} />));
    expect(screen.queryByRole("alertdialog", { name: /^Uzavřít listopad\s2026\?$/ })).toBeNull();
  });

  it("with open exceptions defaults to resolving them first and closes only after choosing the write-off", async () => {
    const user = userEvent.setup();
    const props = closeProps({ openExceptions: 3, openExceptionsMinor: 124_000 });
    render(wrap(<ClosePeriod {...props} />));
    await user.click(screen.getByRole("button", { name: "Uzavřít období" }));
    expect(screen.getByRole("group", { name: /^Zbývá 3 otevřené výjimky \(1\s240,00\sKč\)\.$/ })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /Nejdřív je vyřešit/ })).toBeChecked();
    expect(screen.getByRole("link", { name: "Otevřít výjimky období" })).toHaveAttribute("href", `/app/${ORG}/exceptions?period=2026-11`);
    const confirm = screen.getByRole("button", { name: /^Uzavřít listopad\s2026$/ });
    expect(confirm).toBeDisabled();
    await user.click(screen.getByRole("radio", { name: "Odepsat je a uzavřít" }));
    await user.click(confirm);
    expect(props.close).toHaveBeenCalledWith(expect.objectContaining({ writeOffOpen: true }));
  });

  it.each([
    [{ ok: false, code: "CONFLICT", fieldErrors: { expectedVersion: ["stale"] } }, "Období mezitím změnil někdo jiný (nová úprava). Zkontrolujte součty a uzavřete znovu."],
    [{ ok: false, code: "CONFLICT", fieldErrors: { periodId: ["matching"] } }, "Výpisy se ještě párují. Uzavřít půjde, až párování doběhne. Nic se nezměnilo."],
    [{ ok: false, code: "INTERNAL" }, "Uzavření se nepovedlo a nic se nezměnilo. Zkuste to znovu."],
  ] as const)("keeps the dialog open with the reason when the close is refused (%o)", async (result, message) => {
    const user = userEvent.setup();
    const props = closeProps({ close: vi.fn().mockResolvedValue(result) });
    render(wrap(<ClosePeriod {...props} />));
    await user.click(screen.getByRole("button", { name: "Uzavřít období" }));
    await user.click(screen.getByRole("button", { name: /^Uzavřít listopad\s2026$/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(screen.getByRole("alertdialog", { name: /^Uzavřít listopad\s2026\?$/ })).toBeInTheDocument();
  });

  it("cannot be opened while an earlier period is open, matching runs or the browser is offline", async () => {
    const { rerender } = render(wrap(<ClosePeriod {...closeProps({ canClose: false })} />));
    expect(screen.getByRole("button", { name: "Uzavřít období" })).toBeDisabled();
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    rerender(wrap(<ClosePeriod {...closeProps()} />));
    window.dispatchEvent(new Event("offline"));
    await waitFor(() => expect(screen.getByRole("button", { name: "Uzavřít období" })).toBeDisabled());
    online.mockRestore();
  });
});

describe("AdjustmentDialog", () => {
  const props = () => ({
    orgId: ORG,
    periodId: PERIOD,
    advisors: [
      { id: ADVISOR_A, name: "Tomáš Krejčí" },
      { id: ADVISOR_B, name: "Lenka Marková" },
    ],
    snapshots: [{ id: SNAPSHOT, advisorId: ADVISOR_A, month: "2026-10" }],
    create: vi.fn().mockResolvedValue({ ok: true, value: { id: SNAPSHOT, periodVersion: 5 } }),
  });

  it("checks the amount and the reason before sending haléře", async () => {
    const user = userEvent.setup();
    const input = props();
    render(wrap(<AdjustmentDialog {...input} />));
    await user.click(screen.getByRole("button", { name: "Vytvořit úpravu" }));
    const dialog = screen.getByRole("dialog", { name: "Nová úprava" });
    await user.type(screen.getByLabelText("Částka (Kč)"), "=1+1");
    await user.click(screen.getByRole("button", { name: "Uložit úpravu" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Zadejte nenulovou částku");
    await user.clear(screen.getByLabelText("Částka (Kč)"));
    await user.type(screen.getByLabelText("Částka (Kč)"), "1 500,00");
    await user.type(screen.getByLabelText("Důvod"), "ab");
    await user.click(screen.getByRole("button", { name: "Uložit úpravu" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Napište důvod, aspoň 3 znaky.");
    expect(input.create).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText("Důvod"), "c — chybějící provize");
    await user.click(screen.getByRole("button", { name: "Uložit úpravu" }));
    expect(input.create).toHaveBeenCalledWith({ orgId: ORG, periodId: PERIOD, advisorId: ADVISOR_A, amountMinor: 150_000, reason: "abc — chybějící provize" });
    expect(await screen.findByText("Úprava uložena.")).toBeInTheDocument();
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
  });

  it("moves focus to the field to fix and keeps the example amount on one line (M9 re-check R9)", async () => {
    const user = userEvent.setup();
    render(wrap(<AdjustmentDialog {...props()} />));
    await user.click(screen.getByRole("button", { name: "Vytvořit úpravu" }));
    // The default text matcher folds U+00A0 into a space, so read the hint itself.
    expect(screen.getByLabelText("Částka (Kč)").getAttribute("aria-describedby")).toBe("adjustment-amount-hint");
    expect(document.getElementById("adjustment-amount-hint")?.textContent).toContain("např. 1\u00a0500,00 nebo");
    await user.click(screen.getByRole("button", { name: "Uložit úpravu" }));
    expect(screen.getByLabelText("Částka (Kč)")).toHaveFocus();
    await user.type(screen.getByLabelText("Částka (Kč)"), "250");
    await user.click(screen.getByRole("button", { name: "Uložit úpravu" }));
    expect(screen.getByLabelText("Důvod")).toHaveFocus();
  });

  it("shows the server's refusal inside the dialog", async () => {
    const user = userEvent.setup();
    const input = { ...props(), create: vi.fn().mockResolvedValue({ ok: false, code: "PERIOD_CLOSED" }) };
    render(wrap(<AdjustmentDialog {...input} />));
    await user.click(screen.getByRole("button", { name: "Vytvořit úpravu" }));
    await user.type(screen.getByLabelText("Částka (Kč)"), "-250");
    await user.type(screen.getByLabelText("Důvod"), "Oprava");
    await user.click(screen.getByRole("button", { name: "Uložit úpravu" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Období je mezitím uzavřené");
    expect(input.create).toHaveBeenCalledWith(expect.objectContaining({ amountMinor: -25_000 }));
  });
});

describe("SplitsSettings", () => {
  const splits = {
    earliestMonth: "2026-11",
    advisors: [
      { advisorId: ADVISOR_A, name: "Tomáš Krejčí", current: { splitBp: 6_000, effectiveFrom: "2019-01" }, history: [{ splitBp: 6_000, effectiveFrom: "2019-01" }] },
      { advisorId: ADVISOR_B, name: "Lenka Marková", current: null, history: [] },
    ],
  };

  it("lists the splits and sends a new one in basis points from the chosen month", async () => {
    const user = userEvent.setup();
    const add = vi.fn().mockResolvedValue({ ok: true, value: { splitBp: 5_550, effectiveFrom: "2026-12" } });
    render(wrap(<SplitsSettings orgId={ORG} splits={splits} defaultMonth="2026-12" add={add} />));
    expect(screen.getByRole("row", { name: /Tomáš Krejčí/ })).toHaveTextContent(/60\s%\sod\sledna\s2019/);
    expect(screen.getByRole("row", { name: /Lenka Marková/ })).toHaveTextContent("Podíl zatím není nastavený.");
    const from = screen.getByLabelText("Platí od");
    expect(from).toHaveValue("2026-12");
    // Months before the first open period are not offered; names follow the UI language.
    const months = within(from).getAllByRole("option").map((option) => option.getAttribute("value"));
    expect(months.at(-1)).toBe("2026-11");
    expect(within(from).getByRole("option", { name: /^Listopad\s2026$/ })).toBeInTheDocument();
    await user.type(screen.getByLabelText("Podíl (%)"), "55,5");
    await user.click(screen.getByRole("button", { name: "Uložit podíl" }));
    expect(add).toHaveBeenCalledWith({ orgId: ORG, advisorId: ADVISOR_A, splitBp: 5_550, effectiveFrom: "2026-12" });
    expect(await screen.findByRole("status")).toHaveTextContent("Podíl uložen.");
  });

  it("explains a refused month and an invalid percentage", async () => {
    const user = userEvent.setup();
    const add = vi.fn().mockResolvedValue({ ok: false, code: "VALIDATION", fieldErrors: { effectiveFrom: ["closed_period"] } });
    render(wrap(<SplitsSettings orgId={ORG} splits={splits} defaultMonth="2026-12" add={add} />));
    await user.type(screen.getByLabelText("Podíl (%)"), "120");
    await user.click(screen.getByRole("button", { name: "Uložit podíl" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Zadejte podíl 0–100 %");
    expect(add).not.toHaveBeenCalled();
    await user.clear(screen.getByLabelText("Podíl (%)"));
    await user.type(screen.getByLabelText("Podíl (%)"), "50");
    await user.click(screen.getByRole("button", { name: "Uložit podíl" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Ten měsíc je už uzavřený");
  });
});
