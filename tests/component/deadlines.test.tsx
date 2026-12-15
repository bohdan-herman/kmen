import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";

import { DeadlinesScreen } from "@/features/deadlines/components/deadlines-screen";
import type { DeadlineItemDto, DeadlinesDto } from "@/features/deadlines/server/deadlines";
import cs from "@/i18n/messages/cs.json";

const action = vi.fn();
vi.mock("@/features/deadlines/server/actions", () => ({ deadlineAction: (...args: unknown[]) => action(...args) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => "/app/o/deadlines" }));

/** The deadlines screen (04-screens §10): sections, the legal citation inline, optimistic done with undo, rollback. */

const ORG = "00000000-0000-4000-8000-000000000001";

function renewal(extra: Partial<DeadlineItemDto> = {}): DeadlineItemDto {
  return {
    key: "renewal_notice|policy:p1:2027-01-24",
    kind: "renewal_notice",
    subjectKey: "policy:00000000-0000-4000-8000-0000000000p1:2027-01-24",
    dueOn: "2026-12-10",
    status: "open",
    snoozedUntil: null,
    note: null,
    assigneeId: null,
    assigneeName: null,
    version: null,
    advisorId: "a",
    advisorName: "Tomáš Krejčí",
    policyId: "00000000-0000-4000-8000-0000000000a1",
    policyNumber: "LP-0012345",
    clientName: "Kučerová Hana",
    insurerCode: "LIP",
    insurerName: "Lipová",
    productLine: "motor_liability",
    noticeDeadline: "2026-12-17",
    renewsOn: "2027-01-24",
    month: null,
    citation: {
      rule: {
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
      periodEnd: "2027-01-28",
      noticeDeadline: "2026-12-17",
      sendByDate: "2026-12-10",
      marginDays: 5,
      holidaysSkipped: [],
    },
    missingRule: false,
    canAct: true,
    ...extra,
  };
}

function screenWith(items: DeadlineItemDto[], role: "manager" | "advisor" = "advisor") {
  const data: DeadlinesDto = { today: "2026-12-09", items, assignees: [], advisors: [] };
  render(
    <NextIntlClientProvider locale="cs" messages={cs}>
      <DeadlinesScreen orgId={ORG} data={data} filter={{ mine: false, kind: null, advisor: null }} role={role} />
    </NextIntlClientProvider>,
  );
}

describe("DeadlinesScreen", () => {
  it("lists the renewal this week with its sentence, relative due and the rule on demand", async () => {
    const user = userEvent.setup();
    screenWith([renewal()]);
    expect(screen.getByRole("heading", { name: /Tento týden · 7\.\s12\.\s2026 – 13\.\s12\.\s2026/ })).toBeInTheDocument();
    expect(screen.getByText("Odeslat výpověď: Kučerová Hana")).toBeInTheDocument();
    expect(screen.getByText("zítra")).toBeInTheDocument();
    expect(screen.getByText(/výpověď musí dorazit do 17. 12. 2026/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "§ 2807 OZ" }));
    expect(screen.getByText(/Nejde o právní radu/)).toBeInTheDocument();
  });

  it("marks done optimistically and offers undo", async () => {
    const user = userEvent.setup();
    action.mockResolvedValueOnce({ ok: true, value: { version: 1 } });
    screenWith([renewal()]);
    await user.click(screen.getByRole("button", { name: "Hotovo" }));
    expect(await screen.findByText("Označeno jako hotové.")).toBeInTheDocument();
    const done = screen.getByRole("heading", { name: /Hotové tento měsíc/ }).parentElement;
    expect(done === null ? null : within(done).getByText("Odeslat výpověď: Kučerová Hana")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Zpět" })).toBeInTheDocument();
    expect(action).toHaveBeenCalledWith(ORG, expect.objectContaining({ version: null, action: { op: "done" } }));
  });

  it("rolls back when saving fails", async () => {
    const user = userEvent.setup();
    action.mockResolvedValueOnce({ ok: false, code: "UNAVAILABLE" });
    screenWith([renewal()]);
    await user.click(screen.getByRole("button", { name: "Hotovo" }));
    expect(await screen.findByText("Změnu se nepodařilo uložit. Zkuste to znovu.")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: /Hotové tento měsíc/ })).toBeNull();
  });

  it("disables actions on items the user may not act on (an advisor and the payout day)", () => {
    screenWith([renewal({ key: "payout_due|payout:2026-11", kind: "payout_due", subjectKey: "payout:2026-11", policyId: null, citation: null, month: "2026-11", canAct: false })]);
    expect(screen.getByText(/Výplata poradcům za listopad 2026/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Hotovo" })).toBeDisabled();
  });

  it("says when this week is empty and names the nearest deadline", () => {
    screenWith([renewal({ dueOn: "2026-12-15" })]);
    expect(screen.getByText(/Tento týden nic. Nejbližší: 15. 12. 2026 — Kučerová Hana./)).toBeInTheDocument();
  });

  it("names the payout when it is the nearest deadline (M9 re-check R8)", () => {
    screenWith([
      renewal({
        key: "payout_due|payout:2026-12",
        kind: "payout_due",
        subjectKey: "payout:2026-12",
        dueOn: "2027-01-10",
        advisorId: null,
        advisorName: null,
        policyId: null,
        policyNumber: null,
        clientName: null,
        insurerCode: null,
        insurerName: null,
        productLine: null,
        noticeDeadline: null,
        renewsOn: null,
        month: "2026-12",
        citation: null,
      }),
    ]);
    expect(screen.getByText("Tento týden nic. Nejbližší: 10. 1. 2027 — výplata poradcům za prosinec 2026.")).toBeInTheDocument();
  });

  it("shows the first-run empty state", () => {
    screenWith([]);
    expect(screen.getByText(/Termíny se počítají ze smluv v kmeni/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Přidat smlouvu" })).toBeInTheDocument();
  });

  it("shows ten rows per section with Zobrazit všech N, and pages Později with Načíst další (M9 review M5)", async () => {
    const user = userEvent.setup();
    const day = (base: string, index: number) => `${base}-${String(index + 1).padStart(2, "0")}`;
    const overdue = Array.from({ length: 25 }, (_, index) => renewal({ key: `o${index}`, clientName: `Po termínu ${index}`, dueOn: day("2026-11", index) }));
    const later = Array.from({ length: 23 }, (_, index) => renewal({ key: `l${index}`, clientName: `Později ${index}`, dueOn: day("2027-01", index) }));
    screenWith([...overdue, ...later]);
    const sectionOf = (name: RegExp) => screen.getByRole("heading", { name }).closest("section") as HTMLElement;
    const rows = (section: HTMLElement) => within(section).getAllByText(/^Odeslat výpověď:/);

    const overdueSection = sectionOf(/^Po termínu \(25\)$/);
    expect(rows(overdueSection)).toHaveLength(10);
    await user.click(within(overdueSection).getByRole("button", { name: "Zobrazit všech 25" }));
    expect(rows(overdueSection)).toHaveLength(25);
    expect(within(overdueSection).queryByRole("button", { name: /Zobrazit všech/ })).toBeNull();

    const laterSection = sectionOf(/^Později \(23\)$/);
    expect(rows(laterSection)).toHaveLength(10);
    await user.click(within(laterSection).getByRole("button", { name: "Načíst další" }));
    expect(rows(laterSection)).toHaveLength(20);
    await user.click(within(laterSection).getByRole("button", { name: "Načíst další" }));
    expect(rows(laterSection)).toHaveLength(23);
    expect(within(laterSection).queryByRole("button", { name: "Načíst další" })).toBeNull();
  });

  it("collapses the overdue section to one summary row on phones until it is opened", async () => {
    const user = userEvent.setup();
    screenWith([renewal({ key: "o1", dueOn: "2026-11-02" }), renewal({ key: "o2", dueOn: "2026-11-03" }), renewal()]);
    const overdue = screen.getByRole("heading", { name: /^Po termínu \(2\)$/ }).closest("section") as HTMLElement;
    // Hidden below md by a class; the summary row stands in for it.
    expect(overdue).toHaveClass("hidden", "md:flex");
    const summary = screen.getByRole("button", { name: /^Po termínu 2\s*zobrazit$/ });
    expect(summary).toHaveClass("md:hidden");
    await user.click(summary);
    expect(overdue).not.toHaveClass("hidden");
    expect(screen.queryByRole("button", { name: /^Po termínu 2/ })).toBeNull();
  });

  it("keeps missed renewals in a quiet collapsed Zmeškané section, out of Po termínu (R2)", async () => {
    const user = userEvent.setup();
    screenWith([renewal({ key: "m1", dueOn: "2026-11-20", noticeDeadline: "2026-12-01", renewsOn: "2027-01-15" }), renewal()]);
    expect(screen.queryByRole("heading", { name: /^Po termínu/ })).toBeNull();
    const toggle = screen.getByRole("button", { name: "Zmeškané (1)" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText(/Výpověď už nestihne dorazit/)).toBeNull();
    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Výpověď už nestihne dorazit — smlouva se prodlouží 15. 1. 2027.")).toBeInTheDocument();
    expect(screen.getByText("zmeškáno")).toBeInTheDocument();
  });

  it("keeps the filters in a Filtry sheet on phones and counts the active ones", async () => {
    const user = userEvent.setup();
    const data: DeadlinesDto = { today: "2026-12-09", items: [renewal()], assignees: [], advisors: [] };
    render(
      <NextIntlClientProvider locale="cs" messages={cs}>
        <DeadlinesScreen orgId={ORG} data={data} filter={{ mine: false, kind: "renewal_notice", advisor: null }} role="manager" />
      </NextIntlClientProvider>,
    );
    await user.click(screen.getByRole("button", { name: "Filtry (1)" }));
    const sheet = screen.getByRole("dialog", { name: "Filtry" });
    expect(within(sheet).getByLabelText("Druh")).toHaveValue("renewal_notice");
    expect(within(sheet).getByLabelText("Poradce")).toBeInTheDocument();
  });
});
