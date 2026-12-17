import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { SandboxForm } from "@/features/demo/components/sandbox-form";

const createSandboxAction = vi.fn(async () => ({ error: "SANDBOX_CAP" as const }));
vi.mock("@/features/demo/server/actions", () => ({ createSandboxAction: () => createSandboxAction() }));

const COPY = {
  load: "Načíst ukázku",
  loading: "Vytvářím ukázku…",
  note: "Ukázka se vytvoří jako samostatná organizace a za 7 dní se smaže.",
  errors: { SANDBOX_CAP: "Právě běží 25 ukázek.", SANDBOX_EXISTS: "Jednu ukázku už máte.", SANDBOX_DAILY: "Dnes už tři ukázky.", RATE_LIMITED: "Příliš mnoho pokusů.", DEMO_LOCKED: "Ve sdílené ukázce ne.", FAILED: "Nepodařilo se." },
};

describe("SandboxForm (M9 review M14)", () => {
  it("offers the sample as a working secondary action after the page's own primary", async () => {
    render(<SandboxForm copy={COPY} tone="secondary" lead={<button type="button">Nová smlouva</button>} />);
    const lead = screen.getByRole("button", { name: "Nová smlouva" });
    const load = screen.getByRole("button", { name: "Načíst ukázku" });
    expect(lead.compareDocumentPosition(load) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(load).toBeEnabled();
    expect(screen.getByText(COPY.note)).toBeVisible();
    await userEvent.setup().click(load);
    expect(createSandboxAction).toHaveBeenCalledOnce();
    expect(await screen.findByRole("alert")).toHaveTextContent("Právě běží 25 ukázek.");
  });
});
