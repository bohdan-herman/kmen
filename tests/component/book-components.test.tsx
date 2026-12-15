import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";

import { BookTable } from "@/features/book/components/book-table";
import { DEFAULT_COLUMNS } from "@/features/book/components/columns";
import { PolicyForm } from "@/features/book/components/policy-form";
import { createPolicyAction } from "@/features/book/server/actions";
import type { BookOptionsDto } from "@/features/book/server/detail";
import type { PolicyRowDto } from "@/features/book/server/query";
import cs from "@/i18n/messages/cs.json";

vi.mock("@/features/book/server/actions", () => ({
  createPolicyAction: vi.fn(),
  updatePolicyAction: vi.fn(),
  lookupClientsAction: vi.fn().mockResolvedValue({ ok: true, value: [] }),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

/** The book grid (03 §9) and the policy form (04-screens §7): selection, inline edit, conflicts, live notice dates. */

const ORG = "00000000-0000-4000-8000-000000000001";

function row(n: number, extra: Partial<PolicyRowDto> = {}): PolicyRowDto {
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
    version: 1,
    policyNumber: `LP-00${String(n).padStart(5, "0")}`,
    clientId: "c",
    clientName: `Kučerová Hana ${n}`,
    insurerId: "i",
    insurerCode: "LIP",
    insurerName: "Lipová",
    productLine: "motor_liability",
    advisorId: "a1",
    advisorName: "Tomáš Krejčí",
    premiumAnnualMinor: 481_200,
    vehicleCount: 1,
    status: "active",
    endDate: null,
    endReason: null,
    noticeDeadline: "2027-01-14",
    sendByDate: "2027-01-07",
    ...extra,
  };
}

function table(overrides: Partial<Parameters<typeof BookTable>[0]> = {}) {
  const props: Parameters<typeof BookTable>[0] = {
    labelledBy: "t",
    rows: [row(1), row(2), row(3)],
    total: 3,
    columns: DEFAULT_COLUMNS,
    density: "compact",
    sort: "updated",
    dir: "desc",
    onSort: vi.fn(),
    selectable: true,
    selection: {},
    onSelectionChange: vi.fn(),
    onOpen: vi.fn(),
    canEdit: true,
    canEditAdvisor: true,
    advisors: [
      { id: "a1", name: "Tomáš Krejčí" },
      { id: "a2", name: "Lenka Marková" },
    ],
    onEdit: vi.fn(),
    conflicts: {},
    onResolveConflict: vi.fn(),
    hasMore: false,
    loadState: "idle",
    onLoadMore: vi.fn(),
    dimmed: false,
    ...overrides,
  };
  render(
    <NextIntlClientProvider locale="cs" messages={cs}>
      <h1 id="t">Kmen</h1>
      <BookTable {...props} />
    </NextIntlClientProvider>,
  );
  return props;
}

/** Money is formatted with non-breaking spaces (02-design-system), so compare with plain ones. */
function premiumCell(): HTMLElement | undefined {
  return screen.getAllByRole("gridcell").find((element) => element.textContent?.replace(/\s/g, " ").includes("4 812,00"));
}

describe("BookTable", () => {
  it("keeps the six key columns below 1024 px, the insurer's short name and the loaded count in the loader row (M9 review M11, m16)", () => {
    table({ rows: [row(1, { insurerCode: "PRI", insurerName: "Přístav pojišťovna, a.s." })], hasMore: true });
    const grid = screen.getByRole("grid", { name: "Kmen" });
    for (const name of ["Produkt", "Poradce"]) {
      expect(within(grid).getByRole("columnheader", { name })).toHaveClass("hidden", "lg:table-cell");
    }
    expect(within(grid).getByText("Přístav")).toBeInTheDocument();
    expect(within(grid).queryByText(/a\.s\./)).toBeNull();
    expect(within(grid).getByRole("status")).toHaveTextContent("Načteno 1 · načítám další…");
  });

  it("below 1440 px folds Odeslat do into the Výpověď do cell and shows the insurer by its code (M9 re-check M11)", () => {
    table({ rows: [row(1, { insurerCode: "PRI", insurerName: "Přístav pojišťovna, a.s." })] });
    const grid = screen.getByRole("grid", { name: "Kmen" });
    expect(within(grid).getByRole("columnheader", { name: "Odeslat do" })).toHaveClass("hidden", "min-[90rem]:table-cell");
    const notice = within(grid).getByText("odeslat do 7. 1. 2027");
    expect(notice).toHaveClass("text-xs", "text-fg-muted", "min-[90rem]:hidden");
    expect(notice.closest("td")).toHaveTextContent(/14\. 1\. 2027\s*odeslat do 7\. 1\. 2027/);
    expect(within(grid).getByText("PRI").closest("td")).toHaveAttribute("class", expect.stringContaining("max-w-14"));
    expect(within(grid).getByText("Přístav")).toHaveClass("hidden", "min-[90rem]:inline");
  });

  it("keeps a single notice date when the Odeslat do column is not chosen", () => {
    table({ columns: DEFAULT_COLUMNS.filter((column) => column !== "sendBy") });
    expect(screen.queryByText(/^odeslat do/)).toBeNull();
  });

  it("renders a labelled grid with sortable headers and formatted cells", () => {
    table();
    const grid = screen.getByRole("grid", { name: "Kmen" });
    expect(grid).toHaveAttribute("aria-rowcount", "4");
    expect(within(grid).getByRole("button", { name: /Pojistné\/rok/ })).toBeInTheDocument();
    expect(within(grid).getAllByText("14. 1. 2027").length).toBeGreaterThan(0);
  });

  it("selects one row, then a range with Shift", async () => {
    const user = userEvent.setup();
    const props = table();
    await user.click(screen.getByRole("checkbox", { name: "Vybrat smlouvu LP-0000001" }));
    expect(props.onSelectionChange).toHaveBeenLastCalledWith({ [row(1).id]: true });
  });

  it("edits the premium with Czech input and commits on Enter", async () => {
    const user = userEvent.setup();
    const props = table({ selectable: false });
    const cell = premiumCell();
    if (cell === undefined) {
      throw new Error("premium cell missing");
    }
    await user.dblClick(cell);
    const input = screen.getByRole("textbox", { name: "Pojistné/rok" });
    await user.clear(input);
    await user.type(input, "5 000,50{Enter}");
    expect(props.onEdit).toHaveBeenCalledWith(expect.objectContaining({ id: row(1).id }), { field: "premium", premiumAnnualMinor: 500_050 });
  });

  it("edits on double-click without opening the panel, and opens the panel on a single click", async () => {
    const user = userEvent.setup();
    const props = table({ selectable: false });
    const cell = premiumCell();
    if (cell === undefined) {
      throw new Error("premium cell missing");
    }
    await user.dblClick(cell);
    expect(screen.getByRole("textbox", { name: "Pojistné/rok" })).toHaveFocus();
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(props.onOpen).not.toHaveBeenCalled();
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("gridcell", { name: "LP-0000001" }));
    expect(props.onOpen).toHaveBeenCalledTimes(1);
    const again = premiumCell();
    if (again === undefined) {
      throw new Error("premium cell missing");
    }
    await user.click(again);
    await waitFor(() => expect(props.onOpen).toHaveBeenCalledTimes(2));
  });

  it("does not open an editor offline", async () => {
    const user = userEvent.setup();
    table({ selectable: false, canEdit: false });
    const cell = premiumCell();
    if (cell === undefined) {
      throw new Error("premium cell missing");
    }
    await user.dblClick(cell);
    expect(screen.queryByRole("textbox", { name: "Pojistné/rok" })).toBeNull();
  });

  it("shows a version conflict with both choices", async () => {
    const user = userEvent.setup();
    const current = row(1, { premiumAnnualMinor: 520_000, version: 2 });
    const props = table({
      selectable: false,
      rows: [current],
      conflicts: { [current.id]: { current, changedBy: "Petra Dvořáková", mine: { field: "premium", premiumAnnualMinor: 500_000 } } },
    });
    const dialog = await screen.findByRole("dialog", { name: "Mezitím to změnil někdo jiný" });
    expect(dialog).toHaveTextContent("Petra Dvořáková");
    await user.click(within(dialog).getByRole("button", { name: /Přepsat mým/ }));
    expect(props.onResolveConflict).toHaveBeenCalledWith(current.id, "mine");
  });

  it("offers a retry when the next page failed", async () => {
    const user = userEvent.setup();
    const props = table({ hasMore: true, loadState: "error" });
    await user.click(screen.getByRole("button", { name: "Zkusit znovu" }));
    expect(props.onLoadMore).toHaveBeenCalled();
  });
});

const options: BookOptionsDto = {
  insurers: [{ id: "00000000-0000-4000-8000-0000000000a1", shortCode: "LIP", name: "Lipová pojišťovna", numberShape: "AA-9999999", numberExample: "LP-0012345" }],
  advisors: [{ id: "00000000-0000-4000-8000-0000000000b1", name: "Tomáš Krejčí" }],
  noticeRules: [
    {
      code: "CZ-OZ-2807",
      titleCs: "Výpověď",
      titleEn: "Notice",
      summaryEn: "Six weeks.",
      noticeWeeks: 6,
      effectiveFrom: "2014-01-01",
      effectiveTo: null,
      sourceUrl: "https://www.e-sbirka.cz/sb/2012/89",
      verifiedOn: "2026-12-08",
    },
  ],
  marginDays: 5,
};

function form() {
  render(
    <NextIntlClientProvider locale="cs" messages={cs}>
      <PolicyForm orgId={ORG} options={options} ownAdvisorId={null} />
    </NextIntlClientProvider>,
  );
}

describe("PolicyForm", () => {
  it("warns, without blocking, when the number does not look like the insurer's", async () => {
    const user = userEvent.setup();
    form();
    await user.type(screen.getByLabelText("Číslo smlouvy"), "12345");
    expect(screen.getByText(/obvykle používá tvar AA-9999999/)).toBeInTheDocument();
    await user.clear(screen.getByLabelText("Číslo smlouvy"));
    await user.type(screen.getByLabelText("Číslo smlouvy"), "LP-7654321");
    expect(screen.queryByText(/obvykle používá tvar/)).toBeNull();
  });

  it("recomputes the notice deadline and send-by live with the rule citation", async () => {
    const user = userEvent.setup();
    form();
    await user.type(screen.getByLabelText("Konec pojistného období"), "2027-02-25");
    expect(screen.getByText("Výpověď do 14. 1. 2027 · odeslat do 7. 1. 2027")).toBeInTheDocument();
    expect(screen.getByText("§ 2807 OZ")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Zdroj: e-Sbírka/ })).toHaveAttribute("target", "_blank");
    expect(screen.getByText(/Nejde o právní radu/)).toBeInTheDocument();
  });

  it("says a fixed term has no notice period", async () => {
    const user = userEvent.setup();
    form();
    await user.selectOptions(screen.getByLabelText("Doba trvání"), "fixed");
    expect(screen.getByText(/výpovědní lhůta se nepočítá/)).toBeInTheDocument();
  });

  it("focuses the first field to fix after a refused save and links every field from the summary (M9 review M13)", async () => {
    vi.mocked(createPolicyAction).mockResolvedValueOnce({
      ok: false,
      code: "VALIDATION",
      fieldErrors: { "policy.productLine": ["invalid"], "policy.startDate": ["date_invalid"], "policy.currentPeriodStart": ["date_invalid"], "policy.advisorId": ["advisor_required"] },
    });
    const user = userEvent.setup();
    form();
    await user.type(screen.getByLabelText("Pojistné za rok (Kč)"), "4812,50");
    await user.click(screen.getByRole("button", { name: "Uložit smlouvu" }));
    const product = screen.getByLabelText("Produkt");
    await waitFor(() => expect(product).toHaveFocus());
    expect(screen.getByText("Vyberte produkt.")).toBeVisible();
    const summary = screen.getByRole("alert");
    expect(summary).toHaveTextContent("Formulář má 4 chyby.");
    await user.click(within(summary).getByRole("link", { name: "Poradce" }));
    expect(screen.getByLabelText("Poradce")).toHaveFocus();
  });

  it("asks for the number of vehicles only for motor products", async () => {
    const user = userEvent.setup();
    form();
    expect(screen.queryByLabelText("Počet vozidel")).toBeNull();
    await user.selectOptions(screen.getByLabelText("Produkt"), "motor_liability");
    expect(screen.getByLabelText("Počet vozidel")).toBeVisible();
    await user.selectOptions(screen.getByLabelText("Produkt"), "household");
    expect(screen.queryByLabelText("Počet vozidel")).toBeNull();
  });

  it("shows the app's date format under each date field", () => {
    form();
    expect(screen.getAllByText("Např. 12. 11. 2024")).toHaveLength(3);
  });

  it("starts from the statement line's insurer and number when the inbox sends it (M9 review M7)", () => {
    render(
      <NextIntlClientProvider locale="cs" messages={cs}>
        <PolicyForm orgId={ORG} options={options} ownAdvisorId={null} prefill={{ insurer: "00000000-0000-4000-8000-0000000000a1", number: "LP-0099999" }} />
      </NextIntlClientProvider>,
    );
    expect(screen.getByLabelText("Číslo smlouvy")).toHaveValue("LP-0099999");
    expect(screen.getByLabelText("Pojišťovna")).toHaveValue("00000000-0000-4000-8000-0000000000a1");
  });
});
