import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";

import { LibraryGrid } from "@/features/statements/components/library-grid";
import type { LibraryDto } from "@/features/statements/server/library";
import cs from "@/i18n/messages/cs.json";

/** The statement library (04-screens §3): cell states, the file popover, discard and keyboard paths. */

const ORG = "00000000-0000-4000-8000-000000000001";
const FILE = "00000000-0000-4000-8000-0000000000f1";

const library: LibraryDto = {
  months: ["2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"],
  insurers: [
    { id: "lip", shortCode: "LIP", name: "Lipová pojišťovna", statementDay: 10, sinceMonth: "2026-01" },
    { id: "ros", shortCode: "ROS", name: "Rosnička pojišťovna", statementDay: 5, sinceMonth: "2026-09" },
  ],
  files: [
    {
      fileId: FILE,
      insurerId: "lip",
      month: "2026-11",
      name: "Lipova_2026-11.xlsx",
      sizeBytes: 412_000,
      status: "stored",
      uploadedAt: "2026-12-08T09:00:00.000Z",
      uploadedBy: "Jana Horáková",
      isSample: false,
      latestImport: { importId: "imp", status: "received", rowCount: 1_412, skippedRowCount: 0, matchedCount: 0 },
    },
  ],
};

function grid(discard = vi.fn().mockResolvedValue({ ok: true })) {
  render(
    <NextIntlClientProvider locale="cs" messages={cs}>
      <LibraryGrid orgId={ORG} library={library} nowIso="2026-12-20T10:00:00.000Z" discard={discard} />
    </NextIntlClientProvider>,
  );
  return discard;
}

describe("LibraryGrid", () => {
  it("names every cell's state, so the grid reads without the glyphs", () => {
    grid();
    expect(screen.getByRole("button", { name: /^Lipová pojišťovna, listopad\s2026: nahráno · páruje se$/ })).toBeVisible();
    expect(screen.getByRole("img", { name: /^Rosnička pojišťovna, listopad\s2026: po termínu$/ })).toBeVisible();
    expect(screen.getByRole("img", { name: /^Rosnička pojišťovna, srpen\s2026: neočekává se$/ })).toBeVisible();
    expect(screen.getByText(/● přijato a spárováno · ○ čeká na import/)).toBeVisible();
  });

  it("opens a cell's files with download and discard", async () => {
    const discard = grid();
    await userEvent.click(screen.getByRole("button", { name: /^Lipová pojišťovna, listopad/ }));
    const popover = screen.getByRole("dialog");
    expect(within(popover).getByText("Lipova_2026-11.xlsx")).toBeVisible();
    expect(within(popover).getByRole("link", { name: "Stáhnout originál" })).toHaveAttribute("href", `/api/files/${FILE}?orgId=${ORG}`);
    await userEvent.click(within(popover).getByRole("button", { name: "Zahodit soubor" }));
    const confirm = screen.getByRole("alertdialog", { name: "Zahodit Lipova_2026-11.xlsx?" });
    await userEvent.click(within(confirm).getByRole("button", { name: "Zahodit" }));
    expect(discard).toHaveBeenCalledWith({ orgId: ORG, fileId: FILE });
  });

  it("explains a refused discard in a closed month", async () => {
    grid(vi.fn().mockResolvedValue({ ok: false, code: "PERIOD_CLOSED" }));
    await userEvent.click(screen.getByRole("button", { name: /^Lipová pojišťovna, listopad/ }));
    await userEvent.click(screen.getByRole("button", { name: "Zahodit soubor" }));
    await userEvent.click(screen.getByRole("button", { name: "Zahodit" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/^Měsíc listopad\s2026 je uzavřený/);
  });

  it("is one tab stop; arrow keys move between cells", async () => {
    grid();
    const start = screen.getByRole("button", { name: /^Lipová pojišťovna, listopad/ });
    expect(start).toHaveAttribute("tabindex", "0");
    expect(screen.getByRole("img", { name: /^Rosnička pojišťovna, listopad/ })).toHaveAttribute("tabindex", "-1");
    start.focus();
    await userEvent.keyboard("{ArrowDown}");
    expect(screen.getByRole("img", { name: /^Rosnička pojišťovna, listopad/ })).toHaveFocus();
    await userEvent.keyboard("{ArrowLeft}");
    expect(screen.getByRole("img", { name: /^Rosnička pojišťovna, říjen/ })).toHaveFocus();
    await userEvent.keyboard("{ArrowRight}{ArrowRight}");
    expect(screen.getByRole("img", { name: /^Rosnička pojišťovna, listopad/ })).toHaveFocus();
  });
});
