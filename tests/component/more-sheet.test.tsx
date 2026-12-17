import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";

import { MoreSheet } from "@/features/orgs/components/more-sheet";
import messages from "@/i18n/messages/cs.json";

const refresh = vi.fn();
let pathname = "/app/o/deadlines";
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh }), usePathname: () => pathname }));

/** The phone tab bar's *Více* (03 §25.3, M9 review B1): the destinations outside the bar, language, sign-out. */

const LINKS = [
  { href: "/app/o", label: "Přehled", exact: true, icon: null },
  { href: "/app/o/statements", label: "Výpisy", exact: false, icon: null },
  { href: "/app/o/clients", label: "Klienti", exact: false, icon: null },
  { href: "/app/o/settings", label: "Nastavení", exact: false, icon: null },
];

function renderSheet(actions: { signOut?: () => Promise<void>; setLocale?: (form: FormData) => Promise<void> } = {}) {
  const signOut = actions.signOut ?? vi.fn().mockResolvedValue(undefined);
  const setLocale = actions.setLocale ?? vi.fn().mockResolvedValue(undefined);
  const setTheme = vi.fn<(form: FormData) => Promise<void>>().mockResolvedValue(undefined);
  render(
    <NextIntlClientProvider locale="cs" messages={messages} timeZone="Europe/Prague">
      <MoreSheet links={LINKS} signOut={signOut} setLocale={setLocale} setTheme={setTheme} theme="system" />
    </NextIntlClientProvider>,
  );
  return { signOut, setLocale, setTheme };
}

describe("MoreSheet", () => {
  it("opens a sheet with every remaining destination and closes when one is chosen", async () => {
    const user = userEvent.setup();
    pathname = "/app/o/deadlines";
    renderSheet();
    const trigger = screen.getByRole("button", { name: "Více" });
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    await user.click(trigger);
    const sheet = screen.getByRole("dialog", { name: "Více" });
    for (const link of LINKS) {
      expect(screen.getByRole("link", { name: link.label })).toHaveAttribute("href", link.href);
    }
    expect(sheet).toContainElement(screen.getByRole("button", { name: "English" }));
    expect(sheet).toContainElement(screen.getByRole("button", { name: "Odhlásit se" }));
    await user.click(screen.getByRole("link", { name: "Klienti" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Více" })).toBeNull());
  });

  it("marks itself and the open destination as current", async () => {
    const user = userEvent.setup();
    pathname = "/app/o/clients/42";
    renderSheet();
    expect(screen.getByRole("button", { name: "Více" })).toHaveClass("text-accent-text");
    await user.click(screen.getByRole("button", { name: "Více" }));
    expect(screen.getByRole("link", { name: "Klienti" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Přehled" })).not.toHaveAttribute("aria-current");
  });

  it("switches the language and signs out", async () => {
    const user = userEvent.setup();
    pathname = "/app/o/book";
    const { signOut, setLocale } = renderSheet();
    expect(screen.getByRole("button", { name: "Více" })).not.toHaveClass("text-accent-text");
    await user.click(screen.getByRole("button", { name: "Více" }));
    await user.click(screen.getByRole("button", { name: "English" }));
    await waitFor(() => expect(setLocale).toHaveBeenCalledTimes(1));
    const form = vi.mocked(setLocale).mock.calls[0]?.[0];
    expect(form?.get("locale")).toBe("en");
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(screen.queryByRole("dialog", { name: "Více" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Více" }));
    await user.click(screen.getByRole("button", { name: "Odhlásit se" }));
    await waitFor(() => expect(signOut).toHaveBeenCalledTimes(1));
  });

  it("switches the theme on the page at once and stores it (M9 review B1)", async () => {
    const user = userEvent.setup();
    pathname = "/app/o/book";
    const { setTheme } = renderSheet();
    await user.click(screen.getByRole("button", { name: "Více" }));
    // Short labels that fit three columns at 375 px (M9 re-check R1).
    expect(within(screen.getByRole("group", { name: "Motiv" })).getAllByRole("button").map((button) => button.textContent)).toEqual(["Systém", "Světlý", "Tmavý"]);
    expect(screen.getByRole("button", { name: "Systém" })).toHaveAttribute("aria-pressed", "true");
    await user.click(screen.getByRole("button", { name: "Tmavý" }));
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(screen.getByRole("button", { name: "Tmavý" })).toHaveAttribute("aria-pressed", "true");
    await waitFor(() => expect(setTheme).toHaveBeenCalledTimes(1));
    expect(setTheme.mock.calls[0]?.[0].get("theme")).toBe("dark");
    await user.click(screen.getByRole("button", { name: "Systém" }));
    expect(document.documentElement.dataset.theme).toBeUndefined();
  });
});
