import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SignUpForm } from "@/features/account/components/sign-up-form";
import { signUpCopy } from "@/features/account/server/copy";
import cs from "@/i18n/messages/cs.json";

// Turnstile itself is Cloudflare's script; here it answers with the test token at once.
vi.mock("@/features/account/components/turnstile", () => ({
  Turnstile: ({ onToken }: { onToken: (token: string) => void }) => {
    queueMicrotask(() => onToken("XXXX.DUMMY.TOKEN.XXXX"));
    return null;
  },
}));

const assign = vi.fn();

beforeEach(() => {
  vi.stubGlobal("location", { ...window.location, assign });
});

afterEach(() => {
  vi.unstubAllGlobals();
  assign.mockReset();
});

function renderForm(next: string | null = null) {
  const createOrganization = vi.fn().mockResolvedValue({ ok: true, value: { orgId: "org-1" } });
  render(
    <SignUpForm
      copy={signUpCopy({ locale: "cs", messages: cs })}
      locale="cs"
      siteKey="1x00000000000000000000BB"
      next={next}
      createOrganization={createOrganization}
    />,
  );
  return createOrganization;
}

async function fill(values: { name?: string; org?: string; email?: string; password?: string }) {
  const user = userEvent.setup();
  if (values.name !== undefined) await user.type(screen.getByLabelText("Jméno a příjmení"), values.name);
  if (values.org !== undefined) await user.type(screen.getByLabelText("Název organizace"), values.org);
  if (values.email !== undefined) await user.type(screen.getByLabelText("E-mail"), values.email);
  if (values.password !== undefined) await user.type(screen.getByLabelText("Heslo"), values.password);
  return user;
}

describe("SignUpForm", () => {
  it("counts the missing characters while typing, then explains a short password as an error", async () => {
    renderForm();
    const user = await fill({ password: "krátké" });
    expect(screen.getByText("Aspoň 12 znaků · ještě 6 znaků")).toBeInTheDocument();
    expect(screen.getByLabelText("Heslo")).not.toHaveAttribute("aria-invalid");
    await user.click(screen.getByRole("button", { name: "Vytvořit účet" }));
    expect(screen.getByText("Heslo musí mít aspoň 12 znaků, chybí ještě 6.")).toBeInTheDocument();
  });

  it("on submit focuses the first invalid field and, with more than three, lists them all", async () => {
    renderForm();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Vytvořit účet" }));
    const summary = await screen.findByRole("alert");
    expect(summary).toHaveTextContent("Opravte 4 pole:");
    expect(summary.querySelectorAll("a")).toHaveLength(4);
    await vi.waitFor(() => expect(screen.getByLabelText("Jméno a příjmení")).toHaveFocus());
  });

  it("focuses the first invalid field without a summary when only a few are wrong", async () => {
    renderForm();
    const user = await fill({ name: "Petra", org: "Javor" });
    await user.click(screen.getByRole("button", { name: "Vytvořit účet" }));
    await vi.waitFor(() => expect(screen.getByLabelText("E-mail")).toHaveFocus());
    expect(screen.queryByText(/Opravte/)).not.toBeInTheDocument();
  });

  it("flags breached passwords", async () => {
    renderForm();
    const user = await fill({ password: "krátké" });
    await user.clear(screen.getByLabelText("Heslo"));
    await user.type(screen.getByLabelText("Heslo"), "Password1234");
    await user.tab();
    expect(screen.getByText(cs.Auth.passwordBreached)).toBeInTheDocument();
  });

  it("creates the account with the Turnstile token, then the organisation", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(Response.json({}, { status: 200 }));
    vi.stubGlobal("fetch", fetch);
    const createOrganization = renderForm();
    const user = await fill({ name: "Petra Dvořáková", org: "Javor & Partneři", email: "petra@javor.cz", password: "kůň skáče přes 3 ploty" });
    await user.click(screen.getByRole("button", { name: "Vytvořit účet" }));
    await vi.waitFor(() => expect(assign).toHaveBeenCalledWith("/app/org-1"));
    expect(fetch.mock.calls[0]?.[1]?.headers).toMatchObject({ "x-captcha-response": "XXXX.DUMMY.TOKEN.XXXX" });
    expect(createOrganization).toHaveBeenCalledWith({ name: "Javor & Partneři" });
  });

  it("answers a duplicate e-mail neutrally", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ code: "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL" }, { status: 422 })));
    renderForm();
    const user = await fill({ name: "Petra", org: "Javor", email: "petra@javor.cz", password: "kůň skáče přes 3 ploty" });
    await user.click(screen.getByRole("button", { name: "Vytvořit účet" }));
    expect(await screen.findByText(cs.Auth.duplicateEmail)).toBeInTheDocument();
  });

  it("explains a failed bot check", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ code: "VERIFICATION_FAILED" }, { status: 403 })));
    renderForm();
    const user = await fill({ name: "Petra", org: "Javor", email: "petra@javor.cz", password: "kůň skáče přes 3 ploty" });
    await user.click(screen.getByRole("button", { name: "Vytvořit účet" }));
    expect(await screen.findByText(cs.Auth.turnstileFailed)).toBeInTheDocument();
  });

  it("joins through an invitation without creating an organisation", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({}, { status: 200 })));
    const createOrganization = renderForm("/invite/abc");
    expect(screen.queryByLabelText("Název organizace")).not.toBeInTheDocument();
    const user = await fill({ name: "Tomáš Krejčí", email: "tomas@javor.cz", password: "kůň skáče přes 3 ploty" });
    await user.click(screen.getByRole("button", { name: "Vytvořit účet" }));
    await vi.waitFor(() => expect(assign).toHaveBeenCalledWith("/invite/abc"));
    expect(createOrganization).not.toHaveBeenCalled();
  });

  it("falls back to the new-organisation page when the organisation cannot be created", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({}, { status: 200 })));
    const createOrganization = renderForm();
    createOrganization.mockResolvedValue({ ok: false, code: "UNAVAILABLE" });
    const user = await fill({ name: "Petra", org: "Javor", email: "petra@javor.cz", password: "kůň skáče přes 3 ploty" });
    await user.click(screen.getByRole("button", { name: "Vytvořit účet" }));
    await vi.waitFor(() => expect(assign).toHaveBeenCalledWith("/app/new?reason=org-failed"));
  });
});
