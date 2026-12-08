import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import GlobalError from "@/app/global-error";
import cs from "@/i18n/messages/cs.json";
import en from "@/i18n/messages/en.json";

describe("GlobalError", () => {
  it("shows the message in Czech and English with the support code, and retries", async () => {
    const retry = vi.fn();
    // The component renders its own <html>; mount it as the document itself.
    render(<GlobalError error={Object.assign(new Error("x"), { digest: "42" })} retry={retry} />, {
      container: document,
    });
    expect(screen.getByRole("heading", { level: 1, name: cs.Error.title })).toBeInTheDocument();
    expect(screen.getByText(`${en.Error.title} ${en.Error.body}`)).toHaveAttribute("lang", "en");
    expect(screen.getByText("K-42")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: `${cs.Error.action} / ${en.Error.action}` }));
    expect(retry).toHaveBeenCalledOnce();
  });
});
