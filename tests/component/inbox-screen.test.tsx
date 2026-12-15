import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";

import { type InboxActions, InboxScreen } from "@/features/matching/components/inbox/inbox-screen";
import type { ExceptionDetailDto } from "@/features/matching/server/exception-detail";
import type { GroupDto, InboxDto, InboxRowDto } from "@/features/matching/server/inbox";
import messages from "@/i18n/messages/cs.json";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

const ORG = "00000000-0000-4000-8000-000000000001";
const INSURER = "00000000-0000-4000-8000-0000000000a1";

function id(n: number): string {
  return `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
}

function row(n: number, groupKey: string, overrides: Partial<InboxRowDto> = {}): InboxRowDto {
  return {
    id: id(n),
    version: 1,
    kind: groupKey === "duplicate_line" ? "duplicate_line" : "missing_payment",
    groupKey,
    clientName: `Klient ${n}`,
    policyNumber: `VL/2023/${String(n).padStart(6, "0")}`,
    productLine: "household",
    insurerId: INSURER,
    insurerCode: "VLT",
    advisorInitials: "LM",
    amountMinor: 31_840,
    createdAt: "2026-12-01T08:00:00.000Z",
    assigneeName: null,
    canDecide: true,
    ...overrides,
  };
}

function group(groupKey: string, rows: InboxRowDto[], overrides: Partial<GroupDto> = {}): GroupDto {
  return {
    groupKey,
    kind: rows[0]?.kind ?? "missing_payment",
    insurerCode: null,
    insurerName: null,
    count: rows.length,
    moneyMinor: groupKey === "missing_payment" ? -31_840 * rows.length : null,
    rule: null,
    rows,
    nextAfter: null,
    ...overrides,
  };
}

function inbox(groups: GroupDto[], overrides: Partial<InboxDto> = {}): InboxDto {
  return {
    period: "2026-11",
    periods: ["2026-11"],
    periodClosed: false,
    periodEnded: true,
    isManager: true,
    openCount: groups.reduce((sum, item) => sum + item.count, 0),
    missingMinor: 0,
    snoozedCount: 0,
    groups,
    matchingInsurers: [],
    hasImports: true,
    waitingFiles: 0,
    totalLines: 5_712,
    resolved: {},
    rulesCreated: 0,
    claims: [],
    filters: { insurers: [], advisors: [], assignees: [] },
    ...overrides,
  };
}

function detailOf(rowDto: InboxRowDto): ExceptionDetailDto {
  return {
    id: rowDto.id,
    version: rowDto.version,
    kind: rowDto.kind,
    status: "open",
    resolution: null,
    groupKey: rowDto.groupKey,
    insurerId: INSURER,
    insurerCode: "VLT",
    insurerName: "Vltavín",
    period: "2026-11",
    expectedMinor: 31_840,
    actualMinor: null,
    deltaMinor: null,
    explanation: { sentences: [], deltaMinor: -31_840 },
    rules: [],
    suggestion: null,
    line: null,
    policy: null,
    history: [],
    assigneeName: null,
    snoozedUntil: null,
    note: null,
    canDecide: rowDto.canDecide,
  };
}

const MISSING = [1, 2, 3, 4].map((n) => row(n, "missing_payment"));
const DUPLICATES = [5, 6].map((n) => row(n, "duplicate_line"));
const ALL = [...MISSING, ...DUPLICATES];

function actions(overrides: Partial<InboxActions> = {}): InboxActions {
  return {
    resolve: vi.fn(async (input: unknown) => {
      const items = (input as { items: { id: string; version: number }[] }).items;
      return { ok: true as const, value: { updated: items.map((item) => ({ id: item.id, version: item.version + 1 })), conflicts: [] } };
    }),
    reopen: vi.fn(async () => ({ ok: true as const, value: { updated: [], conflicts: [] } })),
    assign: vi.fn(async () => ({ ok: true as const, value: [] })),
    snooze: vi.fn(async () => ({ ok: true as const, value: [] })),
    confirm: vi.fn(async () => ({ ok: true as const, value: [] })),
    manualMatch: vi.fn(async () => ({ ok: true as const, value: { id: id(1), version: 2 } })),
    createRule: vi.fn(async () => ({ ok: true as const, value: { rulesVersion: 2, lineCount: 140 } })),
    detail: vi.fn(async (input: unknown) => {
      const wanted = ALL.find((item) => item.id === (input as { id: string }).id) ?? MISSING[0];
      if (wanted === undefined) throw new Error("fixtures");
      return { ok: true as const, value: detailOf(wanted) };
    }),
    searchPolicies: vi.fn(async () => ({ ok: true as const, value: [] })),
    groupPage: vi.fn(async () => ({ ok: true as const, value: { rows: [], nextAfter: null } })),
    ...overrides,
  };
}

function renderInbox(data: InboxDto, given = actions()) {
  render(
    <NextIntlClientProvider locale="cs" messages={messages}>
      <InboxScreen orgId={ORG} inbox={data} query={{}} today="2026-12-09" actions={given} />
    </NextIntlClientProvider>,
  );
  return given;
}

function rowElement(n: number): HTMLElement {
  const element = document.getElementById(`exception-${id(n)}`);
  if (element === null) throw new Error(`row ${n} not rendered`);
  return element;
}

describe("InboxScreen", () => {
  it("renders groups with counts and opens the first exception", async () => {
    renderInbox(inbox([group("missing_payment", MISSING), group("duplicate_line", DUPLICATES)]));
    const groups = screen.getAllByTestId("inbox-group");
    expect(within(groups[0] as HTMLElement).getByText("Chybějící platby")).toBeVisible();
    expect(within(groups[0] as HTMLElement).getByTestId("group-count")).toHaveTextContent("4");
    expect(within(groups[1] as HTMLElement).getByText("Duplicitní řádky")).toBeVisible();
    expect(screen.getByTestId("open-count")).toHaveTextContent("6");
    expect(rowElement(1)).toHaveAttribute("aria-current", "true");
    expect(await screen.findByTestId("exception-detail")).toHaveTextContent("Nepřišla platba za listopad 2026");
  });

  it("moves with j/k, selects with x and Shift+j, and selects a group with Shift+x", async () => {
    renderInbox(inbox([group("missing_payment", MISSING), group("duplicate_line", DUPLICATES)]));
    const user = userEvent.setup();
    await user.keyboard("j");
    expect(rowElement(2)).toHaveAttribute("aria-current", "true");
    await user.keyboard("k");
    expect(rowElement(1)).toHaveAttribute("aria-current", "true");
    await user.keyboard("x");
    expect(rowElement(1)).toHaveAttribute("aria-selected", "true");
    await user.keyboard("{Shift>}J{/Shift}{Shift>}J{/Shift}");
    expect([1, 2, 3].map((n) => rowElement(n).getAttribute("aria-selected"))).toEqual(["true", "true", "true"]);
    expect(screen.getByTestId("bulk-bar")).toHaveTextContent("3 vybrané");
    await user.keyboard("{Escape}");
    expect(screen.queryByTestId("bulk-bar")).toBeNull();
    await user.keyboard("{Shift>}X{/Shift}");
    expect(screen.getByTestId("bulk-bar")).toHaveTextContent("4 vybrané");
    await user.keyboard("]");
    expect(rowElement(5)).toHaveAttribute("aria-current", "true");
  });

  it("selects the whole group with Shift+x, loading the rows not yet shown (M9 review M8)", async () => {
    const shown = Array.from({ length: 9 }, (_, index) => row(100 + index, "missing_payment"));
    const rest = Array.from({ length: 28 }, (_, index) => row(200 + index, "missing_payment"));
    const groupPage = vi.fn(async () => ({ ok: true as const, value: { rows: rest, nextAfter: null } }));
    const given = renderInbox(inbox([group("missing_payment", shown, { count: 37, nextAfter: id(108) })]), actions({ groupPage }));
    await userEvent.setup().keyboard("{Shift>}X{/Shift}");
    await waitFor(() => expect(screen.getByTestId("bulk-bar")).toHaveTextContent("37 vybraných"));
    expect(screen.getByTestId("bulk-bar")).toHaveTextContent("11 780,80 Kč");
    expect(given.groupPage).toHaveBeenCalledWith(expect.objectContaining({ orgId: ORG, period: "2026-11", groupKey: "missing_payment", after: id(108) }));
  });

  it("says it is still selecting the group and holds the bulk actions until it has (M9 re-check R4)", async () => {
    type Page = Awaited<ReturnType<InboxActions["groupPage"]>>;
    const shown = Array.from({ length: 9 }, (_, index) => row(100 + index, "missing_payment"));
    const rest = Array.from({ length: 14 }, (_, index) => row(200 + index, "missing_payment"));
    let finish: (value: Page) => void = () => undefined;
    const groupPage = vi.fn((): Promise<Page> => new Promise<Page>((resolve) => (finish = resolve)));
    const given = renderInbox(inbox([group("missing_payment", shown, { count: 23, nextAfter: id(108) })]), actions({ groupPage }));
    const user = userEvent.setup();
    await user.keyboard("{Shift>}X{/Shift}");
    const bar = await screen.findByTestId("bulk-bar");
    expect(bar).toHaveTextContent("Vybírám skupinu … 9 z 23");
    expect(within(bar).getByRole("button", { name: /Do reklamace/ })).toBeDisabled();
    await user.keyboard("c");
    expect(given.resolve).not.toHaveBeenCalled();
    finish({ ok: true, value: { rows: rest, nextAfter: null } });
    await waitFor(() => expect(bar).toHaveTextContent("23 vybraných"));
    expect(within(bar).getByRole("button", { name: /Do reklamace/ })).toBeEnabled();
  });

  it("sends a claim for the selection with versions and removes the rows at once", async () => {
    type Answer = Awaited<ReturnType<InboxActions["resolve"]>>;
    let finish: (value: Answer) => void = () => undefined;
    const given = renderInbox(
      inbox([group("missing_payment", MISSING)]),
      actions({ resolve: vi.fn((): Promise<Answer> => new Promise<Answer>((resolve) => (finish = resolve))) }),
    );
    const user = userEvent.setup();
    await user.keyboard("x{Shift>}J{/Shift}");
    await user.keyboard("c");
    expect(given.resolve).toHaveBeenCalledWith({
      orgId: ORG,
      items: [
        { id: id(1), version: 1 },
        { id: id(2), version: 1 },
      ],
      resolution: "claim_raised",
    });
    // Optimistic: the rows are gone and the counter dropped before the server answered.
    expect(document.getElementById(`exception-${id(1)}`)).toBeNull();
    expect(screen.getByTestId("open-count")).toHaveTextContent("2");
    await act(async () => {
      finish({ ok: true, value: { updated: [{ id: id(1), version: 2 }, { id: id(2), version: 2 }], conflicts: [] } });
    });
    expect(await screen.findByText("2 výjimky přidány do reklamace.")).toBeVisible();
  });

  it("acts on the next row while the previous decision is still on its way (rapid c c triage)", async () => {
    type Answer = Awaited<ReturnType<InboxActions["resolve"]>>;
    const answers: ((value: Answer) => void)[] = [];
    const given = renderInbox(inbox([group("missing_payment", MISSING)]), actions({ resolve: vi.fn(() => new Promise<Answer>((resolve) => answers.push(resolve))) }));
    const user = userEvent.setup();
    await user.keyboard("c");
    await user.keyboard("c");
    expect(given.resolve).toHaveBeenCalledTimes(2);
    expect(given.resolve).toHaveBeenNthCalledWith(1, { orgId: ORG, items: [{ id: id(1), version: 1 }], resolution: "claim_raised" });
    expect(given.resolve).toHaveBeenNthCalledWith(2, { orgId: ORG, items: [{ id: id(2), version: 1 }], resolution: "claim_raised" });
    expect(rowElement(3)).toHaveAttribute("aria-current", "true");
    // Settle both requests: a pending async action would keep later tests' transitions pending.
    await act(async () => {
      answers.forEach((answer, index) => answer({ ok: true, value: { updated: [{ id: id(index + 1), version: 2 }], conflicts: [] } }));
    });
  });

  it("puts back exactly the rows that conflicted, flashes them and keeps them selected", async () => {
    const given = renderInbox(
      inbox([group("missing_payment", MISSING)]),
      actions({
        resolve: vi.fn(async () => ({
          ok: true as const,
          value: { updated: [{ id: id(1), version: 2 }], conflicts: [{ id: id(2), current: { status: "resolved", version: 2, changedBy: "Lenka Marková" } }] },
        })),
      }),
    );
    const user = userEvent.setup();
    await user.keyboard("x{Shift>}J{/Shift}c");
    expect(given.resolve).toHaveBeenCalledOnce();
    expect(await screen.findByText(/mezitím změnil\(a\) Lenka Marková/)).toBeVisible();
    // The server data was not refreshed in this test, so both rows return; the conflicting one stays selected.
    // The toast is shown inside the transition; the optimistic rows come back when it ends.
    await waitFor(() => expect(rowElement(2)).toHaveAttribute("aria-selected", "true"));
    expect(rowElement(1)).toHaveAttribute("aria-selected", "false");
  });

  it("says a conflict nobody signed was the re-matching (M9 re-check R5)", async () => {
    renderInbox(
      inbox([group("missing_payment", MISSING)]),
      actions({
        resolve: vi.fn(async () => ({
          ok: true as const,
          value: { updated: [{ id: id(1), version: 2 }], conflicts: [{ id: id(2), current: { status: "open", version: 2, changedBy: null } }] },
        })),
      }),
    );
    await userEvent.setup().keyboard("x{Shift>}J{/Shift}c");
    expect(await screen.findByText("1 výjimka se mezitím změnila (přepárování). Vrátili jsme je; ostatní jsou vyřešené.")).toBeVisible();
  });

  it("rolls back the whole decision when the server refuses it", async () => {
    renderInbox(inbox([group("missing_payment", MISSING)]), actions({ resolve: vi.fn(async () => ({ ok: false as const, code: "PERIOD_CLOSED" as const })) }));
    const user = userEvent.setup();
    await user.keyboard("c");
    expect(await screen.findByText("Chyba: období je uzavřené.")).toBeVisible();
    await waitFor(() => expect(rowElement(1)).toBeInTheDocument());
  });

  it("resolves with e and a digit", async () => {
    const given = renderInbox(inbox([group("missing_payment", MISSING)]));
    const user = userEvent.setup();
    await user.keyboard("e");
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("Vyřešit 1 výjimku");
    await user.keyboard("2");
    expect(given.resolve).toHaveBeenCalledWith({ orgId: ORG, items: [{ id: id(1), version: 1 }], resolution: "accepted_difference" });
  });

  // 1,001 rendered rows: about 2.5 s in jsdom on its own, past the default 5 s
  // when every test file runs at once on a loaded machine.
  it("disables bulk actions over 1,000 selected items", { timeout: 15_000 }, async () => {
    const many = Array.from({ length: 1_001 }, (_, index) => row(index + 10, "missing_payment"));
    renderInbox(inbox([group("missing_payment", many)]));
    const user = userEvent.setup();
    await user.keyboard("{Shift>}X{/Shift}");
    const bar = screen.getByTestId("bulk-bar");
    expect(bar).toHaveTextContent("Najednou lze upravit nejvýš 1 000 položek.");
    expect(within(bar).getByRole("button", { name: /Do reklamace/ })).toBeDisabled();
  });

  it("tells advisors who decides items not assigned to them", async () => {
    const advisorRows = MISSING.map((item) => ({ ...item, canDecide: false }));
    // The detail is what the server says about the row: it must agree with the list.
    const detail = vi.fn(async (input: unknown) => {
      const wanted = advisorRows.find((item) => item.id === (input as { id: string }).id);
      if (wanted === undefined) throw new Error("fixtures");
      return { ok: true as const, value: detailOf(wanted) };
    });
    const given = renderInbox(inbox([group("missing_payment", advisorRows)], { isManager: false }), actions({ detail }));
    expect(await screen.findByText("O této výjimce rozhoduje manažer.")).toBeVisible();
    await userEvent.setup().keyboard("c");
    expect(given.resolve).not.toHaveBeenCalled();
  });

  it("previews and creates the suggested rule for a group", async () => {
    const lip = Array.from({ length: 3 }, (_, index) => row(index + 20, "unknown_policy:rule:x", { kind: "unknown_policy" }));
    const given = renderInbox(
      inbox([group("unknown_policy:rule:x", lip, { kind: "unknown_policy", count: 140, insurerName: "Lipová pojišťovna, a.s.", rule: { insurerId: INSURER, rules: [{ op: "strip_prefix", arg: "LP-" }] } })]),
    );
    const user = userEvent.setup();
    // The detail repeats the rule as its secondary decision; the group header holds the original.
    await user.click(within(screen.getByTestId("inbox-group")).getByRole("button", { name: /Vytvořit pravidlo/ }));
    // By name: toasts are alertdialogs too.
    const dialog = await screen.findByRole("alertdialog", { name: "Vytvořit pravidlo" });
    expect(dialog).toHaveTextContent("Pravidlo by spárovalo 140 z 140 řádků. Bude platit i pro další výpisy pojišťovny Lipová.");
    await user.click(within(dialog).getByRole("button", { name: "Vytvořit pravidlo" }));
    // With the period and filters the count was shown under (QA-11).
    expect(given.createRule).toHaveBeenCalledWith({ orgId: ORG, period: "2026-11", groupKey: "unknown_policy:rule:x", expectedCount: 140 });
    expect(await screen.findByText("Přepárovávám…")).toBeVisible();
  });

  it("shows inbox zero, the first-run state and the closed period", () => {
    const { unmount } = render(
      <NextIntlClientProvider locale="cs" messages={messages}>
        <InboxScreen orgId={ORG} inbox={inbox([], { resolved: { claim_raised: 37 }, rulesCreated: 1 })} query={{}} today="2026-12-09" actions={actions()} />
      </NextIntlClientProvider>,
    );
    expect(screen.getByText("Žádné otevřené výjimky.")).toBeVisible();
    expect(screen.getByText("Všech 5 712 řádků za listopad 2026 je spárováno nebo vyřešeno.")).toBeVisible();
    expect(screen.getByText("do reklamace 37 · pravidla 1")).toBeVisible();
    unmount();
    renderInbox(inbox([], { hasImports: false }));
    expect(screen.getByRole("link", { name: "Importovat výpisy" })).toHaveAttribute("href", `/app/${ORG}/statements/import`);
  });

  it("offers to close only a month that has ended, and no inbox zero before the month's first statement (M9 review M16)", () => {
    renderInbox(inbox([], { periodEnded: false }));
    expect(screen.getByText("Žádné otevřené výjimky.")).toBeVisible();
    expect(screen.queryByRole("link", { name: /Uzavřít/ })).toBeNull();
    cleanup();
    renderInbox(inbox([], { period: "2026-12", totalLines: 0, periodEnded: false }));
    expect(screen.queryByText("Žádné otevřené výjimky.")).toBeNull();
    expect(screen.getByText("Výjimky vznikají při párování výpisů. Za prosinec 2026 zatím nebyl importován žádný.")).toBeVisible();
    expect(screen.getByRole("link", { name: "Importovat výpisy" })).toBeVisible();
    expect(screen.queryByRole("link", { name: /Uzavřít/ })).toBeNull();
  });

  it("before the month's first import offers to import the statements already uploaded (M9 re-check R7)", () => {
    renderInbox(inbox([], { totalLines: 0, waitingFiles: 11 }));
    expect(screen.getByText("Za listopad 2026 čeká 11 výpisů na import.")).toBeVisible();
    expect(screen.getByRole("link", { name: "Importovat 11 výpisů" })).toHaveAttribute("href", `/app/${ORG}/statements/import?month=2026-11&waiting=1`);
    expect(screen.queryByText(/zatím nebyl importován/)).toBeNull();
  });

  it("marks only a due, unpaid month as missing in the payment history (M9 review M6)", async () => {
    const only = MISSING[0];
    if (only === undefined) throw new Error("fixtures");
    const history = [
      { month: "2026-09", paidMinor: 3_184_00, expected: true, elsewhere: false },
      { month: "2026-10", paidMinor: null, expected: false, elsewhere: false },
      { month: "2026-11", paidMinor: null, expected: false, elsewhere: true },
      { month: "2026-12", paidMinor: null, expected: true, elsewhere: false },
    ];
    const detail = vi.fn(async () => ({ ok: true as const, value: { ...detailOf(only), history } }));
    renderInbox(inbox([group("missing_payment", [only])]), actions({ detail }));
    const panel = await screen.findByTestId("exception-detail");
    const rows = within(await within(panel).findByRole("table")).getAllByRole("row").slice(1);
    expect(rows.map((item) => item.textContent)).toEqual([
      expect.stringMatching(/prosinec\s2026.*nepřišlo.*Chybí/),
      expect.stringMatching(/listopad\s2026—přišlo pod jiným číslem/),
      expect.stringMatching(/říjen\s2026—neočekáváno/),
      expect.stringMatching(/září\s2026.*Spárováno/),
    ]);
  });

  it("hides decisions in a closed period", async () => {
    renderInbox(inbox([group("missing_payment", MISSING)], { periodClosed: true }));
    expect(screen.getByText("Období je uzavřené.")).toBeVisible();
    await screen.findByTestId("exception-detail");
    expect(screen.queryByRole("button", { name: /Do reklamace/ })).toBeNull();
  });
});

describe("InboxScreen decision map (M9 review M7)", () => {
  const CANDIDATE = {
    policyId: id(99),
    number: "1046160",
    clientName: "Klient 1",
    productLine: "household" as const,
    advisorName: "Lenka Marková",
    frequency: "annual",
    premiumAnnualMinor: 382_080,
    status: "active",
    isCandidate: true,
  };

  function renderKind(kind: InboxRowDto["kind"], policy: ExceptionDetailDto["policy"] = null) {
    const only = row(1, kind, { kind });
    const detail = vi.fn(async () => ({ ok: true as const, value: { ...detailOf(only), policy } }));
    const given = renderInbox(inbox([group(kind, [only], { kind })]), actions({ detail }));
    return given;
  }

  async function decisionRow(): Promise<HTMLElement> {
    return within(await screen.findByTestId("exception-detail")).findByTestId("decision-row");
  }

  it("matches an unknown policy to its candidate in one step", async () => {
    const given = renderKind("unknown_policy", CANDIDATE);
    const decisions = await decisionRow();
    expect(within(decisions).queryByRole("button", { name: /Do reklamace/ })).toBeNull();
    await userEvent.setup().click(within(decisions).getByRole("button", { name: "Spárovat s 1046160" }));
    expect(given.manualMatch).toHaveBeenCalledWith({ orgId: ORG, exceptionId: id(1), policyId: id(99) });
  });

  it("offers a new policy, prefilled, for an unknown policy without a candidate", async () => {
    renderKind("unknown_policy");
    const decisions = await decisionRow();
    expect(within(decisions).getByRole("link", { name: "Založit smlouvu" })).toHaveAttribute(
      "href",
      `/app/${ORG}/book/new?insurer=${INSURER}&number=${encodeURIComponent("VL/2023/000001")}`,
    );
  });

  it("puts the decision row after the content below 1280 px so it stays pinned while reading (M9 re-check R3)", async () => {
    renderKind("duplicate_line");
    const decisions = await decisionRow();
    const detail = await screen.findByTestId("exception-detail");
    const heading = within(detail).getByRole("heading", { level: 2 });
    expect(decisions).toHaveClass("sticky", "bottom-(--k-tabbar)");
    // Nothing of the detail follows the decision row: it is the last block.
    expect(heading.compareDocumentPosition(decisions) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(detail.lastElementChild).toBe(decisions);
  });

  it("confirms a suggested match", async () => {
    const given = renderKind("suggested_match", CANDIDATE);
    await userEvent.setup().click(within(await decisionRow()).getByRole("button", { name: "Potvrdit návrh" }));
    expect(given.confirm).toHaveBeenCalledOnce();
  });

  it("closes a duplicate line as not an issue at once", async () => {
    const given = renderKind("duplicate_line");
    await userEvent.setup().click(within(await decisionRow()).getByRole("button", { name: "Není problém" }));
    expect(given.resolve).toHaveBeenCalledWith({ orgId: ORG, items: [{ id: id(1), version: 1 }], resolution: "not_an_issue" });
  });

  it("claims an amount mismatch and disputes an unexpected clawback", async () => {
    const given = renderKind("amount_mismatch");
    await userEvent.setup().click(within(await decisionRow()).getByRole("button", { name: /^Do reklamace/ }));
    expect(given.resolve).toHaveBeenCalledWith({ orgId: ORG, items: [{ id: id(1), version: 1 }], resolution: "claim_raised" });
    cleanup();
    const clawback = renderKind("unexpected_clawback");
    await userEvent.setup().click(within(await decisionRow()).getByRole("button", { name: /^Rozporovat/ }));
    expect(clawback.resolve).toHaveBeenCalledWith({ orgId: ORG, items: [{ id: id(1), version: 1 }], resolution: "claim_raised" });
  });

  it("keeps assign and snooze in the menu on phones", async () => {
    (window as { __viewportWidth?: number }).__viewportWidth = 375;
    renderKind("missing_payment");
    const decisions = await decisionRow();
    expect(within(decisions).queryByRole("button", { name: /^Přiřadit/ })).toBeNull();
    await userEvent.setup().click(within(decisions).getByRole("button", { name: /Vyřešit jinak/ }));
    expect(await screen.findByRole("menuitem", { name: /Přiřadit/ })).toBeVisible();
  });
});

describe("InboxScreen phone header (M9 review M10)", () => {
  it("counts active filters on one Filtry button whose sheet holds the filters, and opens search from an icon", async () => {
    render(
      <NextIntlClientProvider locale="cs" messages={messages}>
        <InboxScreen orgId={ORG} inbox={inbox([group("missing_payment", MISSING)])} query={{ kind: "missing_payment" }} today="2026-12-09" actions={actions()} />
      </NextIntlClientProvider>,
    );
    const user = userEvent.setup();
    const search = screen.getByRole("search");
    expect(search).toHaveClass("hidden");
    await user.click(screen.getByRole("button", { name: "Hledat klienta nebo číslo smlouvy" }));
    expect(search).toHaveClass("flex");
    await user.click(screen.getByRole("button", { name: "Filtry (1)" }));
    const sheet = await screen.findByRole("dialog", { name: "Filtry" });
    expect(within(sheet).getByRole("button", { name: /Pojišťovna/ })).toBeVisible();
    expect(within(sheet).getByRole("button", { name: /Druh: chybějící platba/ })).toBeVisible();
  });

  it("puts the claims export in the missing-payment group header", () => {
    renderInbox(inbox([group("missing_payment", MISSING)], { claims: [{ insurerId: INSURER, insurerCode: "VLT", count: 3 }] }));
    const header = within(screen.getByTestId("inbox-group"));
    expect(header.getByRole("button", { name: /Exportovat reklamaci/ })).toBeVisible();
    expect(screen.getAllByRole("button", { name: /Exportovat reklamaci/ })).toHaveLength(1);
  });

  it("keeps the group title readable: the export is an icon button with a tooltip (M9 re-check m5)", async () => {
    const user = userEvent.setup();
    renderInbox(inbox([group("missing_payment", MISSING)], { claims: [{ insurerId: INSURER, insurerCode: "VLT", count: 3 }] }));
    const header = within(screen.getByTestId("inbox-group"));
    const button = header.getByRole("button", { name: "Exportovat reklamaci (CSV)" });
    expect(button).toHaveTextContent("");
    expect(header.getByText(/Chybějící platby/).closest("span.truncate")).toHaveClass("min-w-20");
    // Keyboard focus opens it at once (03 §15).
    button.focus();
    await user.tab({ shift: true });
    await user.tab();
    expect(button).toHaveFocus();
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Exportovat reklamaci (CSV)");
  });
});
