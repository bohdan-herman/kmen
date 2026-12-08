import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SignInForm } from "@/features/account/components/sign-in-form";
import cs from "@/i18n/messages/cs.json";

const assign = vi.fn();

beforeEach(() => {
  vi.stubGlobal("location", { ...window.location, assign });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  assign.mockReset();
});

function renderForm() {
  render(
    <NextIntlClientProvider locale="cs" messages={cs}>
      <SignInForm next="/app/abc" />
    </NextIntlClientProvider>,
  );
}

function answer(status: number, body: unknown = {}, headers: Record<string, string> = {}) {
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(Response.json(body, { status, headers }));
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

async function fillAndSubmit(email: string, password: string) {
  const user = userEvent.setup();
  await user.type(screen.getByLabelText("E-mail"), email);
  if (password !== "") {
    await user.type(screen.getByLabelText("Heslo"), password);
  }
  await user.click(screen.getByRole("button", { name: "Přihlásit se" }));
  return user;
}

describe("SignInForm", () => {
  it("validates before sending anything and keeps what was typed", async () => {
    const fetch = answer(200);
    renderForm();
    await fillAndSubmit("petra@", "");
    expect(screen.getByText(cs.Auth.emailInvalid)).toBeInTheDocument();
    expect(screen.getByText(cs.Auth.required)).toBeInTheDocument();
    expect(screen.getByLabelText("E-mail")).toHaveValue("petra@");
    expect(screen.getByLabelText("E-mail")).toHaveAttribute("aria-invalid", "true");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("signs in and goes to the requested page", async () => {
    const fetch = answer(200);
    renderForm();
    await fillAndSubmit("petra@javor.cz", "kůň skáče přes 3 ploty");
    expect(fetch).toHaveBeenCalledWith(
      "/api/auth/sign-in/email",
      expect.objectContaining({ method: "POST", body: JSON.stringify({ email: "petra@javor.cz", password: "kůň skáče přes 3 ploty", rememberMe: true }) }),
    );
    expect(assign).toHaveBeenCalledWith("/app/abc");
  });

  it("accepts a Czech internationalised domain and sends its ASCII form", async () => {
    const fetch = answer(200);
    renderForm();
    await fillAndSubmit("petra@javor-partneři.cz", "kůň skáče přes 3 ploty");
    expect(JSON.parse(String(fetch.mock.calls[0]?.[1]?.body))).toMatchObject({ email: "petra@xn--javor-partnei-frc.cz" });
  });

  it("shows the server's e-mail refusal next to the field, not as an outage", async () => {
    answer(400, { code: "INVALID_EMAIL" });
    renderForm();
    await fillAndSubmit("tomáš@javor.cz", "kůň skáče přes 3 ploty");
    expect(await screen.findByText(cs.Auth.emailInvalid)).toBeInTheDocument();
    expect(screen.queryByText(cs.Auth.unavailable)).not.toBeInTheDocument();
  });

  it("says neutrally that the credentials do not match, clears the password and focuses it", async () => {
    answer(401, { code: "INVALID_EMAIL_OR_PASSWORD" });
    renderForm();
    await fillAndSubmit("petra@javor.cz", "nesprávné heslo 1");
    expect(await screen.findByText(cs.Auth.wrongCredentials)).toBeInTheDocument();
    expect(screen.getByLabelText("Heslo")).toHaveValue("");
    expect(screen.getByLabelText("Heslo")).toHaveFocus();
    expect(screen.getByLabelText("E-mail")).toHaveValue("petra@javor.cz");
  });

  it("counts down after a rate limit and blocks the button meanwhile", async () => {
    answer(429, { code: "RATE_LIMITED" }, { "Retry-After": "3" });
    renderForm();
    await fillAndSubmit("petra@javor.cz", "nesprávné heslo 1");
    expect(await screen.findByText("Příliš mnoho pokusů. Zkuste to znovu za 3 s.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Přihlásit se" })).toBeDisabled();
    await act(() => new Promise((resolve) => setTimeout(resolve, 1_100)));
    expect(screen.getByText("Příliš mnoho pokusů. Zkuste to znovu za 2 s.")).toBeInTheDocument();
  });

  it("explains an outage with its status code", async () => {
    answer(503);
    renderForm();
    await fillAndSubmit("petra@javor.cz", "kůň skáče přes 3 ploty");
    expect(await screen.findByText(cs.Auth.unavailable)).toBeInTheDocument();
    expect(screen.getByText("Kód 503")).toBeInTheDocument();
  });

  it("marks the button busy and announces progress while signing in", async () => {
    let resolve: (response: Response) => void = () => undefined;
    vi.stubGlobal("fetch", vi.fn().mockReturnValue(new Promise<Response>((done) => (resolve = done))));
    renderForm();
    await fillAndSubmit("petra@javor.cz", "kůň skáče přes 3 ploty");
    expect(screen.getByRole("button", { name: "Přihlásit se" })).toHaveAttribute("aria-busy", "true");
    expect(screen.getByRole("status")).toHaveTextContent(cs.Auth.signingIn);
    await act(async () => resolve(Response.json({}, { status: 200 })));
  });

  it("submits by POST only, so credentials can never end up in a URL", () => {
    answer(200);
    renderForm();
    expect(screen.getByRole("button", { name: "Přihlásit se" }).closest("form")).toHaveAttribute("method", "post");
  });
});
