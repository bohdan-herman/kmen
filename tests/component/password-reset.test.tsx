import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ResetPasswordForm } from "@/features/account/components/reset-password-form";
import { resetPasswordCopy } from "@/features/account/server/copy";
import { ResetLinkDialog } from "@/features/orgs/components/reset-link-dialog";
import cs from "@/i18n/messages/cs.json";

const TOKEN = "A".repeat(43);
const NEW_PASSWORD = "kůň skáče přes 4 ploty";

describe("ResetLinkDialog", () => {
  function renderDialog(issue = vi.fn().mockResolvedValue({ ok: true, value: { url: `https://kmen.example.dev/reset-password#${TOKEN}` } })) {
    render(
      <NextIntlClientProvider locale="cs" messages={cs}>
        <ResetLinkDialog orgId="o" membershipId="m" name="Jana Horáková" isDisabled={false} issue={issue} />
      </NextIntlClientProvider>,
    );
    return issue;
  }

  it("confirms first, then shows the link once with copying focused", async () => {
    const issue = renderDialog();
    await userEvent.click(screen.getByRole("button", { name: "Odkaz pro obnovení hesla pro Jana Horáková" }));
    const confirm = screen.getByRole("alertdialog", { name: cs.Members.resetTitle });
    expect(within(confirm).getByText(cs.Members.resetBody)).toBeInTheDocument();
    expect(issue).not.toHaveBeenCalled();
    await userEvent.click(within(confirm).getByRole("button", { name: cs.Members.resetCreate }));
    expect(issue).toHaveBeenCalledWith("o", { membershipId: "m" });
    const ready = await screen.findByRole("dialog", { name: cs.Members.inviteLinkReady });
    expect(within(ready).getByTestId("reset-link")).toHaveTextContent(`/reset-password#${TOKEN}`);
    expect(within(ready).getByRole("button", { name: "Kopírovat odkaz" })).toHaveFocus();
  });

  it("explains why a member of another organisation cannot get a link", async () => {
    renderDialog(vi.fn().mockResolvedValue({ ok: false, code: "RESET_NOT_ALLOWED" }));
    await userEvent.click(screen.getByRole("button", { name: /Odkaz pro obnovení hesla/ }));
    await userEvent.click(screen.getByRole("button", { name: cs.Members.resetCreate }));
    expect(await screen.findByRole("alert")).toHaveTextContent(cs.Members.resetNotAllowed);
  });
});

describe("ResetPasswordForm", () => {
  const replaceState = vi.spyOn(window.history, "replaceState");

  beforeEach(() => {
    window.location.hash = TOKEN;
  });

  afterEach(() => {
    replaceState.mockClear();
    window.location.hash = "";
  });

  function renderForm(
    preview = vi.fn().mockResolvedValue({ ok: true, value: { status: "valid", email: "jana@example.com" } }),
    reset = vi.fn().mockResolvedValue({ ok: true, value: null }),
  ) {
    render(<ResetPasswordForm copy={resetPasswordCopy({ locale: "cs", messages: cs })} preview={preview} reset={reset} />);
    return { preview, reset };
  }

  it("reads the token from the fragment, removes it from the address bar and names the account", async () => {
    const { preview } = renderForm();
    expect(await screen.findByText("Nastavujete heslo pro účet jana@example.com.")).toBeInTheDocument();
    expect(preview).toHaveBeenCalledWith(TOKEN);
    expect(replaceState).toHaveBeenCalledWith(null, "", "/");
    expect(screen.getByLabelText(cs.Reset.password)).toHaveFocus();
  });

  it("sets the new password and sends the visitor to sign in", async () => {
    const { reset } = renderForm();
    await userEvent.type(await screen.findByLabelText(cs.Reset.password), NEW_PASSWORD);
    await userEvent.click(screen.getByRole("button", { name: cs.Reset.submit }));
    expect(reset).toHaveBeenCalledWith({ token: TOKEN, password: NEW_PASSWORD });
    expect(await screen.findByRole("status")).toHaveTextContent(cs.Reset.done);
    expect(screen.getByRole("link", { name: cs.Reset.signIn })).toHaveAttribute("href", "/sign-in");
  });

  it("checks length and known breached passwords before sending", async () => {
    const { reset } = renderForm();
    const field = await screen.findByLabelText(cs.Reset.password);
    await userEvent.type(field, "kratke");
    await userEvent.click(screen.getByRole("button", { name: cs.Reset.submit }));
    expect(field).toHaveAccessibleDescription(/chybí ještě 6/);
    await userEvent.clear(field);
    await userEvent.type(field, "password1234");
    await userEvent.click(screen.getByRole("button", { name: cs.Reset.submit }));
    expect(field).toHaveAccessibleDescription(cs.Auth.passwordBreached);
    expect(reset).not.toHaveBeenCalled();
  });

  it("says the same thing for every link that does not work", async () => {
    renderForm(vi.fn().mockResolvedValue({ ok: true, value: { status: "invalid" } }));
    expect(await screen.findByRole("alert")).toHaveTextContent(cs.Reset.invalid);
  });

  it("treats a missing or malformed fragment as an invalid link without asking the server", async () => {
    window.location.hash = "short";
    const { preview } = renderForm();
    expect(await screen.findByRole("alert")).toHaveTextContent(cs.Reset.invalid);
    expect(preview).not.toHaveBeenCalled();
  });

  it("switches to the invalid state when the link was used meanwhile", async () => {
    renderForm(undefined, vi.fn().mockResolvedValue({ ok: false, code: "RESET_LINK_INVALID" }));
    await userEvent.type(await screen.findByLabelText(cs.Reset.password), NEW_PASSWORD);
    await userEvent.click(screen.getByRole("button", { name: cs.Reset.submit }));
    expect(await screen.findByRole("alert")).toHaveTextContent(cs.Reset.invalid);
  });
});
