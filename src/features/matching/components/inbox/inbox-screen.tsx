"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { type MouseEvent, useEffect, useEffectEvent, useMemo, useOptimistic, useRef, useState, useTransition } from "react";

import type { Result } from "@/server/errors";
import { buttonClasses } from "@/shared/ui/styles";
import { AppToastRegion, closeToast, toast } from "@/shared/ui/toast";
import { useOnline } from "@/shared/ui/use-online";

import { type InboxQuery, MAX_BULK, type Resolution } from "../../schemas";
import type { BulkOutcome, PolicyOptionDto, VersionedId } from "../../server/decisions";
import type { ExceptionDetailDto } from "../../server/exception-detail";
import type { InboxDto, InboxRowDto } from "../../server/inbox";
import { BulkBar } from "./bulk-bar";
import { type DetailState, InboxDetail } from "./inbox-detail";
import { AssignDialog, HelpDialog, ManualMatchDialog, ResolveDialog, RuleDialog, SnoozeDialog } from "./inbox-dialogs";
import { InboxList } from "./inbox-list";
import { InboxStatus } from "./inbox-status";
import {
  extend,
  flatten,
  type ListGroup,
  listGroups,
  type LoadedPage,
  moveActive,
  moveGroup,
  nextAfterRemoval,
  sumMinor,
  toggle,
  toggleGroup,
  visibleSelection,
} from "./inbox-model";
import { claimsHref, InboxToolbar } from "./inbox-toolbar";

/**
 * The exceptions inbox (04-screens §6, US-21…24): split view from 1280 px,
 * master → detail below. Every decision is optimistic — the rows leave in
 * the same frame — and the server's answer decides: rows changed in the
 * meantime come back, flash and stay selected; a success toast offers undo
 * for six seconds (`u`). The keyboard model is the spec's table.
 */

export interface InboxActions {
  resolve: (input: unknown) => Promise<Result<BulkOutcome>>;
  reopen: (input: unknown) => Promise<Result<BulkOutcome>>;
  assign: (input: unknown) => Promise<Result<VersionedId[]>>;
  snooze: (input: unknown) => Promise<Result<VersionedId[]>>;
  confirm: (input: unknown) => Promise<Result<VersionedId[]>>;
  manualMatch: (input: unknown) => Promise<Result<VersionedId>>;
  createRule: (input: unknown) => Promise<Result<{ rulesVersion: number; lineCount: number }>>;
  detail: (input: unknown) => Promise<Result<ExceptionDetailDto>>;
  searchPolicies: (input: unknown) => Promise<Result<PolicyOptionDto[]>>;
  groupPage: (input: unknown) => Promise<Result<LoadedPage>>;
}

interface InboxScreenProps {
  orgId: string;
  inbox: InboxDto;
  query: InboxQuery;
  /** `YYYY-MM-DD` of the request, so snooze choices match the server's calendar. */
  today: string;
  actions: InboxActions;
}

type Dialog =
  | { type: "rule"; entry: ListGroup }
  | { type: "resolve"; rows: InboxRowDto[]; initial: Resolution }
  | { type: "assign"; rows: InboxRowDto[] }
  | { type: "snooze"; rows: InboxRowDto[] }
  | { type: "manual"; row: InboxRowDto }
  | { type: "help" };

const REMATCH_WATCH_MS = 60_000;
const REFRESH_MS = 2_000;
/** Longer than a dialog's exit (`dur-2`) and React Aria's focus restore after it. */
const FOCUS_RESTORE_MS = 300;

/** Enter and Space keep their meaning on buttons and links. */
function onControl(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && target.closest("button,a,[role=button],[role=checkbox]") !== null;
}

function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  return target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) || target.closest("[role=dialog],[role=alertdialog],[role=menu]") !== null;
}

export function InboxScreen({ orgId, inbox, query, today, actions }: InboxScreenProps) {
  const t = useTranslations("Inbox");
  const router = useRouter();
  const online = useOnline();
  const [, startTransition] = useTransition();
  const searchRef = useRef<HTMLInputElement>(null);

  // Pages loaded with "show all" belong to the inbox they were loaded for; a refresh starts over.
  const [pages, setPages] = useState<{ for: InboxDto; byGroup: Record<string, LoadedPage[]> }>({ for: inbox, byGroup: {} });
  const byGroup = useMemo(() => (pages.for === inbox ? pages.byGroup : {}), [pages, inbox]);
  const [hidden, hide] = useOptimistic(new Set<string>(), (current: Set<string>, ids: readonly string[]) => new Set([...current, ...ids]));
  const [rematching, setRematching] = useState<ReadonlySet<string>>(new Set());
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [anchor, setAnchor] = useState<string | null>(null);
  const [flashIds, setFlashIds] = useState<ReadonlySet<string>>(new Set());
  const [activeId, setActiveId] = useState<string | null>(inbox.groups[0]?.rows[0]?.id ?? null);
  const [showDetail, setShowDetail] = useState(false);
  const [selectMode, setSelectMode] = useState(false);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [details, setDetails] = useState<ReadonlyMap<string, DetailState>>(new Map());
  const [announcement, setAnnouncement] = useState("");
  const [undo, setUndo] = useState<{ items: VersionedId[]; toastKey: string } | null>(null);

  const groups = useMemo(() => listGroups(inbox.groups, byGroup, hidden), [inbox.groups, byGroup, hidden]);
  const visibleGroups = useMemo(() => groups.map((entry) => (rematching.has(entry.group.groupKey) ? { ...entry, rows: [], remaining: 0 } : entry)), [groups, rematching]);
  const rows = useMemo(() => flatten(visibleGroups, collapsed), [visibleGroups, collapsed]);
  const selection = useMemo(() => visibleSelection(rows, selected), [rows, selected]);
  const openCount = visibleGroups.reduce((sum, entry) => sum + (rematching.has(entry.group.groupKey) ? 0 : entry.group.count), 0);
  const active = rows.find((entry) => entry.row.id === activeId)?.row ?? null;
  const decisions = inbox.periodClosed ? "hidden" : online ? "enabled" : "offline";
  // While Shift+x is still loading a group, bulk decisions would act on part of it (M9 re-check R4).
  const [groupLoading, setGroupLoading] = useState<{ groupKey: string; total: number } | null>(null);
  const canAct = decisions === "enabled" && groupLoading === null;

  // --- detail -------------------------------------------------------------
  const detailKey = active === null ? null : `${active.id}:${active.version}`;
  const detailState: DetailState = detailKey === null ? { status: "idle" } : (details.get(detailKey) ?? { status: "loading" });
  const fetchDetail = useEffectEvent((id: string) => actions.detail({ orgId, id }));
  const activeRowId = active?.id ?? null;
  const loaded = detailKey !== null && details.has(detailKey);
  useEffect(() => {
    if (detailKey === null || activeRowId === null || loaded) {
      return;
    }
    fetchDetail(activeRowId).then(
      (result) => setDetails((current) => new Map(current).set(detailKey, result.ok ? { status: "ready", detail: result.value } : { status: "error" })),
      () => setDetails((current) => new Map(current).set(detailKey, { status: "error" })),
    );
  }, [detailKey, activeRowId, loaded]);
  const retryDetail = () => {
    if (detailKey !== null) {
      setDetails((current) => {
        const next = new Map(current);
        next.delete(detailKey);
        return next;
      });
    }
  };

  // --- while a rule re-matches, refresh until its group is gone ------------
  useEffect(() => {
    if (rematching.size === 0) {
      return;
    }
    const started = Date.now();
    const timer = window.setInterval(() => {
      if (Date.now() - started > REMATCH_WATCH_MS) {
        window.clearInterval(timer);
        setRematching(new Set());
        return;
      }
      router.refresh();
    }, REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [rematching, router]);
  // Partial state: imports of the period are still matching.
  useEffect(() => {
    if (inbox.matchingInsurers.length === 0) {
      return;
    }
    const timer = window.setTimeout(() => router.refresh(), REFRESH_MS);
    return () => window.clearTimeout(timer);
  }, [inbox, router]);

  // --- selection announcements (debounced, 03 §19) --------------------------
  useEffect(() => {
    const timer = window.setTimeout(() => setAnnouncement(selection.length === 0 ? "" : t("announce.selected", { count: selection.length })), 500);
    return () => window.clearTimeout(timer);
  }, [selection.length, t]);

  // --- decisions ----------------------------------------------------------
  const decide = (target: readonly InboxRowDto[]): InboxRowDto[] => target.filter((row) => row.canDecide);
  const targets = (): InboxRowDto[] => (selection.length > 0 ? selection : active === null ? [] : [active]);

  /**
   * Moves the cursor past rows that are about to leave the list. Called
   * outside the transition: state set inside an async transition commits only
   * when the request returns, and the next keystroke must already act on the
   * next row (rapid `c` `c` triage). The rows themselves are hidden with the
   * optimistic `hide` inside the transition, so a failure brings them back.
   */
  const moveOn = (ids: readonly string[]) => {
    const next = nextAfterRemoval(rows, activeId, new Set(ids));
    setActiveId(next);
    setSelected(new Set());
    focusList();
  };

  /**
   * Keyboard focus goes back to the list after a decision or a dialog
   * (03 §12, M9 review m19): the trigger has often left with the row, and
   * focus on `body` would drop the next shortcut's context.
   */
  const focusList = () => {
    // After a closing dialog's exit transition and its own focus restore: act only if focus was lost.
    window.setTimeout(() => {
      const lost = document.activeElement === null || document.activeElement === document.body;
      if (lost) {
        document.querySelector<HTMLElement>("[data-inbox-grid]")?.focus({ preventScroll: true });
      }
    }, FOCUS_RESTORE_MS);
  };
  const closeDialog = () => {
    setDialog(null);
    focusList();
  };

  const failToast = (code: string) => {
    toast({ tone: "error", message: code === "PERIOD_CLOSED" ? t("toasts.periodClosed") : code === "CONFLICT" ? t("toasts.groupChanged") : t("toasts.error") });
  };

  const runResolve = (target: readonly InboxRowDto[], resolution: Resolution, note?: string) => {
    const allowed = decide(target);
    if (!canAct || allowed.length === 0 || allowed.length > MAX_BULK) {
      return;
    }
    const items = allowed.map((row) => ({ id: row.id, version: row.version }));
    moveOn(items.map((item) => item.id));
    startTransition(async () => {
      hide(items.map((item) => item.id));
      const result = await actions.resolve({ orgId, items, resolution, ...(note === undefined || note === "" ? {} : { note }) });
      if (!result.ok) {
        setSelected(new Set(items.map((item) => item.id)));
        failToast(result.code);
        return;
      }
      const { updated, conflicts } = result.value;
      const left = openCount - updated.length;
      if (conflicts.length > 0) {
        const conflictIds = new Set(conflicts.map((conflict) => conflict.id));
        setFlashIds(conflictIds);
        setSelected(conflictIds);
        window.setTimeout(() => setFlashIds(new Set()), 1_000);
        const name = conflicts.map((conflict) => conflict.current?.changedBy ?? null).find((value) => value !== null) ?? null;
        toast({
          tone: "error",
          message: name === null ? t("toasts.conflictAnon", { count: conflicts.length, done: updated.length }) : t("toasts.conflict", { count: conflicts.length, name, done: updated.length }),
        });
      } else {
        const toastKey = toast({
          tone: "success",
          message: resolution === "claim_raised" ? t("toasts.claimed", { count: updated.length }) : t("toasts.resolved", { count: updated.length, resolution: t(`resolutions.${resolution}`) }),
          action: { label: t("toasts.undo"), onAction: () => runUndo(updated) },
        });
        setUndo({ items: updated, toastKey });
      }
      setAnnouncement(t("announce.resolved", { count: updated.length, left }));
    });
  };

  const runUndo = (items: VersionedId[]) => {
    setUndo(null);
    startTransition(async () => {
      const result = await actions.reopen({ orgId, items });
      if (!result.ok) {
        failToast(result.code);
        return;
      }
      toast({ tone: "success", message: t("toasts.undone", { count: result.value.updated.length }) });
    });
  };

  const runAssign = (target: readonly InboxRowDto[], assigneeId: string | null) => {
    closeDialog();
    startTransition(async () => {
      const result = await actions.assign({ orgId, ids: target.map((row) => row.id), assigneeId });
      if (result.ok) {
        toast({ tone: "success", message: t("toasts.assigned", { count: result.value.length }) });
      } else {
        failToast(result.code);
      }
    });
  };

  const runSnooze = (target: readonly InboxRowDto[], until: string | null) => {
    closeDialog();
    const ids = target.map((row) => row.id);
    const leaving = until !== null && query.snoozed === undefined;
    if (leaving) {
      moveOn(ids);
    }
    startTransition(async () => {
      if (leaving) {
        hide(ids);
      }
      const result = await actions.snooze({ orgId, ids, until });
      if (result.ok) {
        toast({ tone: "success", message: until === null ? t("toasts.woken", { count: result.value.length }) : t("toasts.snoozed", { count: result.value.length, date: until }) });
      } else {
        failToast(result.code);
      }
    });
  };

  const runConfirm = (target: readonly InboxRowDto[]) => {
    const ids = target.filter((row) => row.kind === "suggested_match").map((row) => row.id);
    if (!canAct || ids.length === 0) {
      return;
    }
    moveOn(ids);
    startTransition(async () => {
      hide(ids);
      const result = await actions.confirm({ orgId, ids });
      if (result.ok) {
        toast({ tone: "success", message: t("toasts.confirmed", { count: result.value.length }) });
      } else {
        failToast(result.code);
      }
    });
  };

  const runManual = (row: InboxRowDto, policy: Pick<PolicyOptionDto, "policyId" | "number">) => {
    setDialog(null);
    moveOn([row.id]);
    startTransition(async () => {
      hide([row.id]);
      const result = await actions.manualMatch({ orgId, exceptionId: row.id, policyId: policy.policyId });
      if (result.ok) {
        toast({ tone: "success", message: t("toasts.matched", { number: policy.number }) });
      } else {
        failToast(result.code);
      }
    });
  };

  const runRule = (entry: ListGroup) => {
    const groupKey = entry.group.groupKey;
    // The group leaves while it re-matches: the cursor moves to the next row, not to "Vyberte výjimku" (m19).
    setActiveId(nextAfterRemoval(rows, activeId, new Set(rows.filter((item) => item.groupKey === groupKey).map((item) => item.row.id))));
    closeDialog();
    setRematching((current) => new Set(current).add(groupKey));
    startTransition(async () => {
      const result = await actions.createRule({ ...query, orgId, period: inbox.period, groupKey, expectedCount: entry.group.count });
      if (result.ok) {
        toast({ tone: "success", message: t("toasts.ruleCreated", { count: result.value.lineCount }) });
        setAnnouncement(t("announce.rule", { count: result.value.lineCount }));
      } else {
        setRematching((current) => {
          const next = new Set(current);
          next.delete(groupKey);
          return next;
        });
        failToast(result.code);
        router.refresh();
      }
    });
  };

  const loadMore = (entry: ListGroup) => {
    if (entry.nextAfter === null) {
      return;
    }
    const after = entry.nextAfter;
    startTransition(async () => {
      const result = await actions.groupPage({ ...query, orgId, period: inbox.period, groupKey: entry.group.groupKey, after });
      if (!result.ok) {
        failToast(result.code);
        return;
      }
      setPages((current) => {
        const base = current.for === inbox ? current.byGroup : {};
        return { for: inbox, byGroup: { ...base, [entry.group.groupKey]: [...(base[entry.group.groupKey] ?? []), result.value] } };
      });
    });
  };

  /**
   * Shift+x selects the whole group, not just the rows on screen (04 §6, M9
   * review M8): the group's remaining pages are loaded (and shown, as "show
   * all" would) until the group is complete or past the bulk limit, so the
   * bar's count and sum are the group's. Selecting an already selected group
   * clears it.
   */
  const selectGroup = (groupKey: string) => {
    const entry = groups.find((item) => item.group.groupKey === groupKey);
    const wasSelected = rows.filter((item) => item.groupKey === groupKey).every((item) => selected.has(item.row.id));
    setSelected(toggleGroup(rows, selected, groupKey));
    if (wasSelected || entry === undefined || entry.nextAfter === null) {
      return;
    }
    const first = entry.nextAfter;
    setGroupLoading({ groupKey, total: entry.group.count });
    startTransition(async () => {
      const loaded: LoadedPage[] = [];
      let after: string | null = first;
      let count = entry.rows.length;
      while (after !== null && count <= MAX_BULK) {
        const result = await actions.groupPage({ ...query, orgId, period: inbox.period, groupKey, after });
        if (!result.ok) {
          failToast(result.code);
          break;
        }
        loaded.push(result.value);
        count += result.value.rows.length;
        after = result.value.nextAfter;
      }
      setPages((current) => {
        const base = current.for === inbox ? current.byGroup : {};
        return { for: inbox, byGroup: { ...base, [groupKey]: [...(base[groupKey] ?? []), ...loaded] } };
      });
      setSelected((current) => new Set([...current, ...loaded.flatMap((page) => page.rows.map((row) => row.id))]));
      setGroupLoading(null);
    });
  };

  // --- pointer --------------------------------------------------------------
  const onRow = (id: string, event: MouseEvent) => {
    if (event.shiftKey) {
      setSelected(extend(rows, selected, anchor ?? activeId, id));
      return;
    }
    if (selectMode) {
      setSelected(toggle(selected, id));
      setAnchor(id);
      return;
    }
    setActiveId(id);
    setShowDetail(true);
    if (!window.matchMedia("(min-width: 80rem)").matches) {
      window.scrollTo({ top: 0 });
    }
  };
  const onCheck = (id: string, event: MouseEvent) => {
    setSelected(event.shiftKey ? extend(rows, selected, anchor, id) : toggle(selected, id));
    setAnchor(id);
  };

  const openResolve = (initial: Resolution) => {
    const target = decide(targets());
    if (canAct && target.length > 0) {
      setDialog({ type: "resolve", rows: target, initial });
    }
  };

  const focusRow = (id: string | null) => {
    setActiveId(id);
    if (id !== null) {
      document.getElementById(`exception-${id}`)?.scrollIntoView({ block: "nearest" });
    }
  };

  // --- keyboard (04-screens §6) --------------------------------------------
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (dialog !== null || event.metaKey || event.ctrlKey || event.altKey || isTyping(event.target)) {
      return;
    }
    if ((event.key === "Enter" || event.key === " ") && onControl(event.target)) {
      return;
    }
    const key = event.key;
    const handled = (() => {
      switch (key) {
        case "j":
        case "J":
        case "ArrowDown": {
          const next = moveActive(rows, activeId, 1);
          if (event.shiftKey && next !== null) {
            setSelected(extend(rows, selected, anchor ?? activeId, next));
            setAnchor((current) => current ?? activeId);
          }
          focusRow(next);
          return true;
        }
        case "k":
        case "K":
        case "ArrowUp": {
          const next = moveActive(rows, activeId, -1);
          if (event.shiftKey && next !== null) {
            setSelected(extend(rows, selected, anchor ?? activeId, next));
            setAnchor((current) => current ?? activeId);
          }
          focusRow(next);
          return true;
        }
        case "x":
        case " ":
          if (activeId !== null) {
            setSelected(toggle(selected, activeId));
            setAnchor(activeId);
          }
          return true;
        case "X": {
          const groupKey = rows.find((entry) => entry.row.id === activeId)?.groupKey;
          if (groupKey !== undefined) {
            selectGroup(groupKey);
          }
          return true;
        }
        case "e":
          openResolve("accepted_difference");
          return true;
        case "c":
          runResolve(targets(), "claim_raised");
          return true;
        case "a":
          if (inbox.isManager && canAct && targets().length > 0) {
            setDialog({ type: "assign", rows: targets() });
          }
          return true;
        case "s":
          if (inbox.isManager && canAct && targets().length > 0) {
            setDialog({ type: "snooze", rows: targets() });
          }
          return true;
        case "r": {
          const entry = groups.find((item) => item.group.groupKey === active?.groupKey);
          if (entry?.group.rule !== null && entry !== undefined && inbox.isManager && canAct) {
            setDialog({ type: "rule", entry });
          }
          return true;
        }
        case "o":
        case "Enter":
          setShowDetail(true);
          document.querySelector<HTMLAnchorElement>("[data-open-source]")?.click();
          return true;
        case "[":
          focusRow(moveGroup(rows, activeId, -1));
          return true;
        case "]":
          focusRow(moveGroup(rows, activeId, 1));
          return true;
        case "/":
          searchRef.current?.focus();
          return true;
        case "u":
          if (undo !== null) {
            closeToast(undo.toastKey);
            runUndo(undo.items);
          }
          return true;
        case "?":
          setDialog({ type: "help" });
          return true;
        case "Escape":
          if (selected.size > 0) {
            setSelected(new Set());
          } else {
            setShowDetail(false);
            focusList();
          }
          return true;
        default:
          return false;
      }
    })();
    if (handled) {
      event.preventDefault();
    }
  });
  useEffect(() => {
    const listener = (event: KeyboardEvent) => onKey(event);
    document.addEventListener("keydown", listener);
    return () => document.removeEventListener("keydown", listener);
  }, []);

  // --- render ---------------------------------------------------------------
  const listLabel = t("listLabel", { period: inbox.period });
  const position = active === null ? null : { index: (groups.find((entry) => entry.group.groupKey === active.groupKey)?.rows.findIndex((row) => row.id === active.id) ?? 0) + 1, count: groups.find((entry) => entry.group.groupKey === active.groupKey)?.group.count ?? 0 };
  const selectionCanConfirm = selection.length > 0 && selection.every((row) => row.kind === "suggested_match");
  const activeRule = groups.find((entry) => entry.group.groupKey === active?.groupKey && entry.group.rule !== null);
  const createPolicyHref = (() => {
    const params = new URLSearchParams();
    if (active !== null) {
      params.set("insurer", active.insurerId);
      if (active.policyNumber !== null) {
        params.set("number", active.policyNumber);
      }
    }
    const search = params.toString();
    return `/app/${orgId}/book/new${search === "" ? "" : `?${search}`}`;
  })();

  return (
    <div className="-mx-4 -mt-6 flex flex-col md:-mx-5 xl:-mx-6 xl:min-h-dvh">
      {/* Below 1280 px the detail replaces list and toolbar, with its own way back (M9 review M10). */}
      <div className={showDetail ? "hidden xl:block" : undefined}>
        <InboxToolbar
          orgId={orgId}
          inbox={{ ...inbox, openCount }}
          query={query}
          searchRef={searchRef}
          showClaims={!visibleGroups.some((entry) => entry.group.kind === "missing_payment")}
          onHelp={() => setDialog({ type: "help" })}
        />
        <InboxStatus inbox={inbox} openCount={openCount} rematching={rematching.size > 0} query={query} orgId={orgId} />
      </div>
      {openCount === 0 && rematching.size === 0 ? null : (
        <div className="xl:grid xl:flex-1 xl:grid-cols-[minmax(420px,40%)_minmax(0,1fr)]">
          <section aria-label={listLabel} className={`relative min-w-0 border-line-strong xl:border-r xl:bg-sunken ${showDetail ? "hidden xl:block" : ""}`}>
            <div className="flex items-center justify-end px-2 md:hidden">
              <button type="button" onClick={() => setSelectMode((current) => !current)} aria-pressed={selectMode} className={`${buttonClasses("ghost", "sm")} min-h-(--k-control-lg) text-accent-text`}>
                {selectMode ? t("selectDone") : t("selectMode")}
              </button>
            </div>
            <InboxList
              groups={visibleGroups}
              collapsed={collapsed}
              selected={selected}
              activeId={activeId}
              flashIds={flashIds}
              label={listLabel}
              canManage={inbox.isManager && canAct}
              rematching={rematching}
              selectMode={selectMode}
              onToggleGroup={(groupKey) => setCollapsed((current) => toggle(current, groupKey))}
              onRow={onRow}
              onCheck={onCheck}
              onRule={(entry) => setDialog({ type: "rule", entry })}
              onMore={loadMore}
              claims={inbox.claims}
              claimsHref={(insurerId) => claimsHref(orgId, insurerId, inbox.period)}
            />
            <BulkBar
              count={selection.length}
              sumMinor={sumMinor(selection)}
              disabled={!canAct}
              loadingGroupOf={groupLoading?.total ?? null}
              canManage={inbox.isManager}
              canConfirm={selectionCanConfirm && inbox.isManager}
              onClear={() => setSelected(new Set())}
              onClaim={() => runResolve(selection, "claim_raised")}
              onResolve={() => openResolve("accepted_difference")}
              onAssign={() => setDialog({ type: "assign", rows: selection })}
              onSnooze={() => setDialog({ type: "snooze", rows: selection })}
              onConfirm={() => runConfirm(selection)}
            />
          </section>
          <section aria-label={t("detailLabel")} className={`min-w-0 bg-canvas xl:sticky xl:top-0 xl:block xl:max-h-dvh xl:overflow-auto ${showDetail ? "" : "hidden"}`}>
            <div className="max-w-detail xl:max-w-none">
              <InboxDetail
                orgId={orgId}
                state={detailState}
                position={position}
                decisions={decisions}
                bulkActive={selection.length > 0}
                onPrev={() => focusRow(moveActive(rows, activeId, -1))}
                onNext={() => focusRow(moveActive(rows, activeId, 1))}
                onBack={() => setShowDetail(false)}
                onRetry={retryDetail}
                onResolve={(resolution) => (resolution === "claim_raised" ? runResolve(targets(), resolution) : openResolve(resolution))}
                onAssign={() => setDialog({ type: "assign", rows: targets() })}
                onSnooze={() => setDialog({ type: "snooze", rows: targets() })}
                onConfirm={() => runConfirm(targets())}
                onManual={() => (active === null ? undefined : setDialog({ type: "manual", row: active }))}
                onDecide={(resolution) => runResolve(targets(), resolution)}
                onMatch={(policyId, number) => (active === null ? undefined : runManual(active, { policyId, number }))}
                onRule={activeRule === undefined || !inbox.isManager || !canAct ? null : () => setDialog({ type: "rule", entry: activeRule })}
                createPolicyHref={createPolicyHref}
              />
            </div>
          </section>
        </div>
      )}

      {dialog?.type === "rule" ? <RuleDialog entry={dialog.entry} onConfirm={() => runRule(dialog.entry)} onClose={closeDialog} /> : null}
      {dialog?.type === "resolve" ? (
        <ResolveDialog
          count={dialog.rows.length}
          initial={dialog.initial}
          manual={dialog.rows.length === 1 && (dialog.rows[0]?.kind === "unknown_policy" || dialog.rows[0]?.kind === "suggested_match")}
          onManual={() => {
            const row = dialog.rows[0];
            setDialog(row === undefined ? null : { type: "manual", row });
          }}
          onConfirm={(resolution, note) => {
            closeDialog();
            runResolve(dialog.rows, resolution, note);
          }}
          onClose={closeDialog}
        />
      ) : null}
      {dialog?.type === "assign" ? (
        <AssignDialog count={dialog.rows.length} people={inbox.filters.assignees} onConfirm={(assigneeId) => runAssign(dialog.rows, assigneeId)} onClose={closeDialog} />
      ) : null}
      {dialog?.type === "snooze" ? (
        <SnoozeDialog count={dialog.rows.length} today={new Date(`${today}T00:00:00Z`)} onConfirm={(until) => runSnooze(dialog.rows, until)} onClose={closeDialog} />
      ) : null}
      {dialog?.type === "manual" ? (
        <ManualMatchDialog
          search={(q) => actions.searchPolicies({ orgId, insurerId: dialog.row.insurerId, q })}
          onConfirm={(policy) => runManual(dialog.row, policy)}
          onClose={closeDialog}
        />
      ) : null}
      {dialog?.type === "help" ? <HelpDialog onClose={closeDialog} /> : null}

      <div role="status" aria-live="polite" className="sr-only">
        {announcement}
      </div>
      <AppToastRegion label={t("toasts.region")} closeLabel={t("close")} />
    </div>
  );
}
