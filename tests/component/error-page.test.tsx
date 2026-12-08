import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";

import ErrorPage from "@/app/error";
import cs from "@/i18n/messages/cs.json";
import en from "@/i18n/messages/en.json";

function renderError(error: unknown, locale: "cs" | "en" = "cs") {
  const retry = vi.fn();
  render(
    <NextIntlClientProvider locale={locale} messages={locale === "cs" ? cs : en}>
      <ErrorPage error={error} retry={retry} />
    </NextIntlClientProvider>,
  );
  return retry;
}

describe("ErrorPage", () => {
  it("explains the failure in Czech and shows the support code", () => {
    renderError(Object.assign(new Error("secret detail"), { digest: "998877" }));
    expect(screen.getByRole("heading", { level: 1, name: cs.Error.title })).toBeInTheDocument();
    expect(screen.getByText(cs.Error.body)).toBeInTheDocument();
    expect(screen.getByText("K-998877")).toBeInTheDocument();
    expect(screen.queryByText(/secret detail/)).not.toBeInTheDocument();
  });

  it("omits the code line when there is no digest", () => {
    renderError(new Error("client-side failure"));
    expect(screen.queryByText(/K-/)).not.toBeInTheDocument();
    expect(screen.queryByText(new RegExp(cs.Error.codeLabel))).not.toBeInTheDocument();
  });

  it("retries the segment when the user asks to reload", async () => {
    const retry = renderError(new Error("x"), "en");
    await userEvent.click(screen.getByRole("button", { name: en.Error.action }));
    expect(retry).toHaveBeenCalledOnce();
  });
});
