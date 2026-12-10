"use client";

import { Check, CircleAlert } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { type FormEvent, type KeyboardEvent, useEffect, useId, useState, useTransition } from "react";
import { Button, ToggleButton, ToggleButtonGroup } from "react-aria-components";

import { addDays } from "@/features/legal/dates";
import { dateOf, weekStart } from "@/shared/calendar-day";
import { formatDate } from "@/shared/format";
import { AppDialog } from "@/shared/ui/dialog";
import { buttonClasses, ICON, INPUT_CLASSES, LABEL_CLASSES } from "@/shared/ui/styles";
import { useOnline } from "@/shared/ui/use-online";

import { groupDeadlines } from "../grouping";
import { DEADLINE_KINDS, type DeadlineFilter, deadlineSearchParams } from "../schemas";
import { deadlineAction } from "../server/actions";
import type { DeadlineItemDto, DeadlinesDto } from "../server/deadlines";
import { DeadlineRow, type RowAction } from "./deadline-row";

type Dialog = { item: DeadlineItemDto; kind: "snooze" | "assign" | "note" } | null;
interface Message {
  tone: "success" | "error";
  text: string;
  undo?: () => void;
}

/**
 * Deadlines (04-screens §10, US-50): overdue, this week day by day, next
 * week, later, then snoozed and done. Filters in the URL (*Vše | Moje*, kind,
 * advisor); actions are optimistic and roll back on failure. Keys: j/k move,
 * d done, Enter expands, m toggles *Moje*.
 */
export function DeadlinesScreen({ orgId, data, filter, role }: { orgId: string; data: DeadlinesDto; filter: DeadlineFilter; role: "owner" | "manager" | "advisor" }) {
  const t = useTranslations("Deadlines");
  const tc = useTranslations("Common");
  const locale = useLocale();
  const router = useRouter();
  const pathname = usePathname();
  const online = useOnline();
  const uid = useId();
  const [pending, startTransition] = useTransition();
  const isManager = role !== "advisor";
  const [overrides, setOverrides] = useState<{ source: DeadlinesDto; items: Record<string, Partial<DeadlineItemDto>> }>({ source: data, items: {} });
  if (overrides.source !== data) {
    setOverrides({ source: data, items: {} });
  }
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [message, setMessage] = useState<Message | null>(null);
  useEffect(() => {
    if (message === null || message.tone === "error") {
      return undefined;
    }
    const timer = window.setTimeout(() => setMessage(null), 6_000);
    return () => window.clearTimeout(timer);
  }, [message]);

  const items = data.items.map((item) => ({ ...item, ...overrides.items[item.key] }));
  const sections = groupDeadlines(items, data.today);
  const day = (value: string) => formatDate(dateOf(value), locale);
  const navigate = (next: DeadlineFilter) => {
    const params = deadlineSearchParams(next).toString();
    startTransition(() => router.push(params === "" ? pathname : `${pathname}?${params}`, { scroll: false }));
  };

  const send = async (item: DeadlineItemDto, action: Exclude<RowAction, { op: "snooze-custom" } | { op: "assign" } | { op: "note" }> | { op: "assign"; assigneeId: string | null } | { op: "note"; note: string }, optimistic: Partial<DeadlineItemDto>, success: string, undo?: () => void) => {
    const before = overrides.items[item.key] ?? {};
    setOverrides((current) => ({ ...current, items: { ...current.items, [item.key]: { ...before, ...optimistic } } }));
    const result = await deadlineAction(orgId, { kind: item.kind, subjectKey: item.subjectKey, version: item.version, action }).catch(() => null);
    if (result?.ok === true) {
      setOverrides((current) => ({ ...current, items: { ...current.items, [item.key]: { ...before, ...optimistic, version: result.value.version } } }));
      setMessage({ tone: "success", text: success, ...(undo === undefined ? {} : { undo }) });
      return;
    }
    setOverrides((current) => ({ ...current, items: { ...current.items, [item.key]: before } }));
    setMessage({ tone: "error", text: result?.code === "VERSION_CONFLICT" ? t("conflict") : t("failed") });
    if (result?.code === "VERSION_CONFLICT") {
      startTransition(() => router.refresh());
    }
  };

  const onAction = (item: DeadlineItemDto, action: RowAction) => {
    switch (action.op) {
      case "done":
        void send(item, action, { status: "done" }, t("doneToast"), () => {
          const latest = { ...item, ...overrides.items[item.key], version: (overrides.items[item.key]?.version ?? item.version ?? 0) + 1 };
          void send(latest, { op: "reopen" }, { status: "open", snoozedUntil: null }, t("reopened"));
        });
        return;
      case "reopen":
        void send(item, action, { status: "open", snoozedUntil: null }, t("reopened"));
        return;
      case "snooze":
        void send(item, action, { status: "snoozed", snoozedUntil: action.until }, t("snoozedToast", { date: day(action.until) }));
        return;
      case "snooze-custom":
        setDialog({ item, kind: "snooze" });
        return;
      case "assign":
      case "note":
        setDialog({ item, kind: action.op });
        return;
    }
  };

  const onDialogSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (dialog === null) {
      return;
    }
    const form = new FormData(event.currentTarget);
    const { item, kind } = dialog;
    setDialog(null);
    if (kind === "snooze") {
      const until = String(form.get("until") ?? "");
      void send(item, { op: "snooze", until }, { status: "snoozed", snoozedUntil: until }, t("snoozedToast", { date: until === "" ? "" : day(until) }));
    } else if (kind === "assign") {
      const assigneeId = String(form.get("assignee") ?? "");
      const name = data.assignees.find((member) => member.id === assigneeId)?.name ?? null;
      void send(item, { op: "assign", assigneeId: assigneeId === "" ? null : assigneeId }, { assigneeId: assigneeId === "" ? null : assigneeId, assigneeName: name }, t("assignedToast"));
    } else {
      const note = String(form.get("note") ?? "");
      void send(item, { op: "note", note }, { note: note.trim() === "" ? null : note.trim() }, t("noteSaved"));
    }
  };

  const order = [...sections.overdue, ...sections.thisWeek.flatMap((group) => group.items), ...sections.nextWeek, ...sections.later, ...sections.snoozed, ...sections.done].map((item) => item.key);
  const activeKey = focusKey ?? order[0] ?? null;
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLSelectElement || event.metaKey || event.ctrlKey || event.altKey) {
      return;
    }
    const index = activeKey === null ? -1 : order.indexOf(activeKey);
    const focusAt = (next: number) => {
      const key = order[Math.max(0, Math.min(order.length - 1, next))];
      if (key !== undefined) {
        setFocusKey(key);
        document.querySelector<HTMLElement>(`[data-deadline-row="${CSS.escape(key)}"]`)?.focus();
      }
    };
    const item = items.find((entry) => entry.key === activeKey);
    if (event.key === "j") {
      event.preventDefault();
      focusAt(index + 1);
    } else if (event.key === "k") {
      event.preventDefault();
      focusAt(index - 1);
    } else if (event.key === "d" && item !== undefined && item.canAct && online && item.status !== "done") {
      event.preventDefault();
      onAction(item, { op: "done" });
    } else if (event.key === "m") {
      event.preventDefault();
      navigate({ ...filter, mine: !filter.mine });
    }
  };

  const row = (item: DeadlineItemDto) => (
    <DeadlineRow
      key={item.key}
      orgId={orgId}
      item={item}
      today={data.today}
      online={online}
      isManager={isManager}
      focused={item.key === activeKey}
      onFocusRow={() => setFocusKey(item.key)}
      onAction={onAction}
    />
  );
  const section = (id: string, title: string, list: DeadlineItemDto[], quiet = false) =>
    list.length === 0 ? null : (
      <section aria-labelledby={`${uid}-${id}`} className="flex flex-col gap-1">
        <h2 id={`${uid}-${id}`} className={`text-sm font-semibold ${quiet ? "text-fg-muted" : "text-fg"}`}>
          {title} ({list.length})
        </h2>
        <ul className="flex flex-col gap-2 md:gap-0">{list.map(row)}</ul>
      </section>
    );

  const monday = weekStart(data.today);
  const weekEnd = addDays(monday, 6);
  const filtered = filter.kind !== null || filter.advisor !== null || filter.mine;
  const nothing = data.items.length === 0;

  return (
    <div className={`flex flex-col gap-6 ${pending ? "opacity-60" : ""}`} onKeyDown={onKeyDown}>
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="mr-2 text-xl font-semibold">{t("title")}</h1>
        <ToggleButtonGroup
          aria-label={t("scope")}
          selectionMode="single"
          disallowEmptySelection
          selectedKeys={[filter.mine ? "mine" : "all"]}
          onSelectionChange={(keys) => navigate({ ...filter, mine: [...keys][0] === "mine" })}
          className="flex rounded-md border border-control"
        >
          {(["all", "mine"] as const).map((id) => (
            <ToggleButton key={id} id={id} className="h-(--k-control-md) px-3 text-base text-fg-muted data-selected:bg-selected data-selected:text-fg">
              {t(`scopes.${id}`)}
            </ToggleButton>
          ))}
        </ToggleButtonGroup>
        <label className="flex items-center gap-2">
          <span className={LABEL_CLASSES}>{t("kind")}</span>
          <select value={filter.kind ?? ""} onChange={(event) => navigate({ ...filter, kind: DEADLINE_KINDS.find((kind) => kind === event.target.value) ?? null })} className={`${INPUT_CLASSES} w-auto`}>
            <option value="">{t("anyKind")}</option>
            {DEADLINE_KINDS.map((kind) => (
              <option key={kind} value={kind}>
                {t(`kinds.${kind}`)}
              </option>
            ))}
          </select>
        </label>
        {isManager ? (
          <label className="flex items-center gap-2">
            <span className={LABEL_CLASSES}>{t("advisor")}</span>
            <select value={filter.advisor ?? ""} onChange={(event) => navigate({ ...filter, advisor: event.target.value === "" ? null : event.target.value })} className={`${INPUT_CLASSES} w-auto`}>
              <option value="">{t("anyAdvisor")}</option>
              {data.advisors.map((advisor) => (
                <option key={advisor.id} value={advisor.id}>
                  {advisor.name}
                </option>
              ))}
            </select>
          </label>
        ) : null}
      </div>

      <p role="status" className={message === null ? "sr-only" : `flex items-center gap-1.5 text-sm ${message.tone === "success" ? "text-success-text" : "text-danger-text"}`}>
        {message === null ? null : message.tone === "success" ? <Check size={16} {...ICON} /> : <CircleAlert size={16} {...ICON} />}
        {message?.text}
        {message?.undo === undefined ? null : (
          <button type="button" onClick={message.undo} className={buttonClasses("link")}>
            {t("undo")}
          </button>
        )}
      </p>
      {online ? null : <p className="text-sm text-fg-muted">{t("offline")}</p>}

      {nothing && !filtered ? (
        <div className="flex max-w-prose flex-col gap-3 py-8">
          <p className="text-base text-fg-muted">{t("empty")}</p>
          <div className="flex flex-wrap gap-2">
            <Link href={`/app/${orgId}/book/new`} className={buttonClasses("primary")}>
              {t("addPolicy")}
            </Link>
          </div>
        </div>
      ) : nothing ? (
        <p className="py-8 text-base text-fg-muted">{t("noResults")}</p>
      ) : (
        <>
          {section("overdue", t("sections.overdue"), sections.overdue)}
          <section aria-labelledby={`${uid}-week`} className="flex flex-col gap-2">
            <h2 id={`${uid}-week`} className="text-sm font-semibold">
              {t("sections.thisWeek", { from: day(monday), to: day(weekEnd) })}
            </h2>
            {sections.thisWeek.length === 0 ? (
              <p className="text-sm text-fg-muted">
                {sections.nearest === null ? t("nothingThisWeek") : t("nothingThisWeekNearest", { date: day(sections.nearest.dueOn), what: sections.nearest.clientName ?? sections.nearest.insurerName ?? "" })}
              </p>
            ) : (
              sections.thisWeek.map((group) => (
                <ul key={group.day} className="flex flex-col gap-2 md:gap-0">
                  {group.items.map(row)}
                </ul>
              ))
            )}
          </section>
          {section("next", t("sections.nextWeek"), sections.nextWeek)}
          {section("later", t("sections.later"), sections.later)}
          {section("snoozed", t("sections.snoozed"), sections.snoozed, true)}
          {section("done", t("sections.done"), sections.done, true)}
        </>
      )}

      {dialog === null ? null : (
        <AppDialog title={t(`dialogs.${dialog.kind}`)} closeLabel={tc("close")} isOpen onOpenChange={(open) => (open ? undefined : setDialog(null))} size="sm">
          <form onSubmit={onDialogSubmit} className="flex flex-col gap-4">
            {dialog.kind === "snooze" ? (
              <label className="flex flex-col gap-1">
                <span className={LABEL_CLASSES}>{t("snoozeUntil")}</span>
                <input type="date" name="until" required min={addDays(data.today, 1)} className={INPUT_CLASSES} />
              </label>
            ) : dialog.kind === "assign" ? (
              <label className="flex flex-col gap-1">
                <span className={LABEL_CLASSES}>{t("assignee")}</span>
                <select name="assignee" defaultValue={dialog.item.assigneeId ?? ""} className={INPUT_CLASSES}>
                  <option value="">{t("nobody")}</option>
                  {data.assignees.map((member) => (
                    <option key={member.id} value={member.id}>
                      {member.name}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <label className="flex flex-col gap-1">
                <span className={LABEL_CLASSES}>{t("note")}</span>
                <textarea name="note" maxLength={500} rows={3} defaultValue={dialog.item.note ?? ""} className={`${INPUT_CLASSES} h-auto py-2 md:h-auto`} />
              </label>
            )}
            <div className="flex justify-end gap-2">
              <Button onPress={() => setDialog(null)} className={buttonClasses("ghost")}>
                {tc("cancel")}
              </Button>
              <button type="submit" disabled={!online} className={buttonClasses("primary")}>
                {t("save")}
              </button>
            </div>
          </form>
        </AppDialog>
      )}
    </div>
  );
}
