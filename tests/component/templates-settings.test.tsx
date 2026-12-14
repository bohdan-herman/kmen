import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";

import { TemplatesSettings } from "@/features/imports/components/templates-settings";
import messages from "@/i18n/messages/cs.json";
import type { Result } from "@/server/errors";

const ORG = "00000000-0000-4000-8000-000000000001";
const UNUSED = "00000000-0000-4000-8000-0000000000c2";
const INSURERS = [
  {
    insurerId: "00000000-0000-4000-8000-0000000000a1",
    shortCode: "LIP",
    name: "Lipová pojišťovna, a.s.",
    active: true,
    templates: [
      { templateId: UNUSED, name: "Měsíční", version: 2, createdAt: "2026-11-20T09:00:00Z", lastUsedAt: null, importCount: 0 },
      { templateId: "00000000-0000-4000-8000-0000000000c1", name: "Měsíční", version: 1, createdAt: "2026-10-02T09:00:00Z", lastUsedAt: "2026-11-05T08:00:00Z", importCount: 3 },
    ],
  },
];

function renderTemplates(remove = vi.fn(async (): Promise<Result<null>> => ({ ok: true, value: null }))) {
  render(
    <NextIntlClientProvider locale="cs" messages={messages}>
      <TemplatesSettings orgId={ORG} insurers={INSURERS} remove={remove} />
    </NextIntlClientProvider>,
  );
  return remove;
}

describe("TemplatesSettings (QA-51)", () => {
  it("lists versions with their last use and offers delete only for an unused one", () => {
    renderTemplates();
    expect(screen.getByRole("heading", { name: /LIP · Lipová pojišťovna/ })).toBeVisible();
    const rows = screen.getAllByRole("row").slice(1);
    expect(rows[0]).toHaveTextContent("Nepoužita");
    expect(rows[1]).toHaveTextContent("5. 11. 2026");
    expect(within(rows[0] as HTMLElement).getByRole("button", { name: "Smazat šablonu Měsíční, verzi 2" })).toBeEnabled();
    expect(within(rows[1] as HTMLElement).queryByRole("button")).toBeNull();
  });

  it("deletes after a confirmation", async () => {
    const remove = renderTemplates();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Smazat šablonu Měsíční, verzi 2" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Smazat šablonu?" });
    await user.click(within(dialog).getByRole("button", { name: "Smazat" }));
    expect(remove).toHaveBeenCalledWith({ orgId: ORG, templateId: UNUSED });
    expect(await screen.findByText("Šablona je smazaná.")).toBeVisible();
  });

  it("says so when an import used the version meanwhile", async () => {
    renderTemplates(vi.fn(async (): Promise<Result<null>> => ({ ok: false, code: "CONFLICT" })));
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Smazat šablonu Měsíční, verzi 2" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Smazat šablonu?" });
    await user.click(within(dialog).getByRole("button", { name: "Smazat" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Šablonu mezitím použil import, smazat ji nejde.");
  });

  it("explains the empty state", () => {
    render(
      <NextIntlClientProvider locale="cs" messages={messages}>
        <TemplatesSettings orgId={ORG} insurers={[]} remove={vi.fn()} />
      </NextIntlClientProvider>,
    );
    expect(screen.getByText(/Zatím žádné šablony/)).toBeVisible();
  });
});
