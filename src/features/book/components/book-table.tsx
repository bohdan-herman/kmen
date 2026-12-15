"use client";

import { type RowSelectionState, useTable } from "@tanstack/react-table";
import { useWindowVirtualizer } from "@tanstack/react-virtual";
import { ArrowDown, ArrowUp } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { type KeyboardEvent, useEffect, useLayoutEffect, useRef, useState } from "react";

import { dateOf } from "@/shared/calendar-day";
import { formatDate, formatMoneyMinor } from "@/shared/format";
import { shortInsurerName } from "@/shared/insurer-name";
import { useHydrated } from "@/shared/ui/use-hydrated";
import { buttonClasses, ICON } from "@/shared/ui/styles";

import type { BookColumn, BookSort } from "../schemas";
import type { AdvisorOptionDto } from "../server/detail";
import type { PolicyRowDto } from "../server/query";
import { BOOK_COLUMN_DEFS, BOOK_FEATURES, COLUMN_META, type ColumnId, visibilityState } from "./columns";
import { AdvisorEditor, ConflictAnchor, PremiumEditor, type RowConflict } from "./inline-cells";

export type InlineEditRequest = { field: "premium"; premiumAnnualMinor: number } | { field: "advisor"; advisor: AdvisorOptionDto };

interface BookTableProps {
  labelledBy: string;
  rows: PolicyRowDto[];
  /** All rows of the filter; null while the count is unknown. */
  total: number | null;
  columns: readonly BookColumn[];
  density: "compact" | "comfortable";
  sort: BookSort;
  dir: "asc" | "desc";
  onSort: (sort: BookSort) => void;
  /** Managers select rows for bulk actions. */
  selectable: boolean;
  selection: RowSelectionState;
  onSelectionChange: (next: RowSelectionState) => void;
  onOpen: (row: PolicyRowDto) => void;
  /** False offline or for viewers who may not edit; premium is editable in one's own book. */
  canEdit: boolean;
  canEditAdvisor: boolean;
  advisors: AdvisorOptionDto[];
  onEdit: (row: PolicyRowDto, edit: InlineEditRequest) => void;
  conflicts: Readonly<Record<string, RowConflict>>;
  onResolveConflict: (rowId: string, choice: "theirs" | "mine") => void;
  hasMore: boolean;
  loadState: "idle" | "loading" | "error";
  onLoadMore: () => void;
  /** Rows of a previous filter while the new one loads (03 §9.2: dimmed, no spinner). */
  dimmed: boolean;
}

/** How long a click on an editable cell waits for a second click before opening the panel. */
const DOUBLE_CLICK_MS = 300;

const ROW_PX = { compact: 32, comfortable: 40 } as const;
const ROW_CLASS = { compact: "h-(--k-row-compact)", comfortable: "h-(--k-row-comfortable)" } as const;
/** Rows in the server HTML, before the virtualizer can measure the window. */
const SSR_ROWS = 40;
/** Load the next page when the last 20 rows come into view (03 §9.2). */
const PREFETCH_ROWS = 20;
/** A row checkbox's hit area: the box on a mouse, 44 px around it on touch (16 + 2 × 14; 02 §5, M9 review M12, re-check R6). */
const CHECK_HIT = "-m-3.5 flex p-3.5 pointer-fine:m-0 pointer-fine:p-0";

interface Focus {
  row: number;
  col: number;
}

/**
 * The book grid (03 §9, ADR 0014): APG grid semantics with one tab stop and
 * roving focus, virtualised rows (≤ 60 in the DOM) against the window
 * scroll, server-side sort by header, row selection with Shift ranges,
 * inline edit of premium and advisor, and an infinite keyset loader.
 */
export function BookTable(props: BookTableProps) {
  const { rows, columns, density, selectable, selection, onSelectionChange } = props;
  const t = useTranslations("Book");
  const locale = useLocale();
  const hydrated = useHydrated();
  const table = useTable({
    features: BOOK_FEATURES,
    columns: BOOK_COLUMN_DEFS,
    data: rows,
    getRowId: (row) => row.id,
    enableRowSelection: selectable,
    state: { rowSelection: selection, columnVisibility: visibilityState(columns) },
    onRowSelectionChange: (updater) => onSelectionChange(typeof updater === "function" ? updater(selection) : updater),
  });
  const visible = table.getVisibleLeafColumns().map((column) => column.id as ColumnId);
  const colCount = visible.length + (selectable ? 1 : 0);
  const tableRows = table.getRowModel().rows;

  const bodyRef = useRef<HTMLTableSectionElement>(null);
  const [scrollMargin, setScrollMargin] = useState(0);
  useLayoutEffect(() => {
    setScrollMargin((bodyRef.current?.getBoundingClientRect().top ?? 0) + window.scrollY);
  }, []);
  const virtualizer = useWindowVirtualizer({
    count: tableRows.length,
    estimateSize: () => ROW_PX[density],
    overscan: 10,
    scrollMargin,
    useFlushSync: false,
  });
  const items = hydrated ? virtualizer.getVirtualItems() : tableRows.slice(0, SSR_ROWS).map((_, index) => ({ index, start: index * ROW_PX[density] }));
  const lastIndex = items.at(-1)?.index ?? 0;
  const { hasMore, loadState, onLoadMore } = props;
  useEffect(() => {
    if (hasMore && loadState === "idle" && lastIndex >= tableRows.length - PREFETCH_ROWS) {
      onLoadMore();
    }
  }, [hasMore, loadState, lastIndex, tableRows.length, onLoadMore]);

  const [focus, setFocus] = useState<Focus>({ row: -1, col: 0 });
  const [editing, setEditing] = useState<{ rowId: string; field: "premium" | "advisor" } | null>(null);
  const anchor = useRef<number | null>(null);
  const tableRef = useRef<HTMLTableElement>(null);
  const pendingFocus = useRef(false);
  const openTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(openTimer.current), []);

  useEffect(() => {
    if (!pendingFocus.current) {
      return;
    }
    pendingFocus.current = false;
    tableRef.current?.querySelector<HTMLElement>(`[data-cell="${focus.row}:${focus.col}"]`)?.focus();
  });

  const moveTo = (row: number, col: number) => {
    const next = { row: Math.max(-1, Math.min(tableRows.length - 1, row)), col: Math.max(0, Math.min(colCount - 1, col)) };
    if (next.row >= 0) {
      virtualizer.scrollToIndex(next.row, { align: "auto" });
    }
    pendingFocus.current = true;
    setFocus(next);
  };

  const toggleRow = (index: number, range: boolean) => {
    const row = tableRows[index];
    if (!selectable || row === undefined) {
      return;
    }
    const next = { ...selection };
    if (range && anchor.current !== null) {
      const [from, to] = [Math.min(anchor.current, index), Math.max(anchor.current, index)];
      for (const item of tableRows.slice(from, to + 1)) {
        next[item.id] = true;
      }
    } else if (next[row.id] === true) {
      delete next[row.id];
    } else {
      next[row.id] = true;
    }
    anchor.current = index;
    onSelectionChange(next);
  };

  const columnAt = (col: number): ColumnId | "select" => (selectable ? (col === 0 ? "select" : (visible[col - 1] ?? "number")) : (visible[col] ?? "number"));

  const editableField = (row: PolicyRowDto, column: ColumnId | "select"): "premium" | "advisor" | null => {
    if (!props.canEdit) {
      return null;
    }
    if (column === "premium") {
      return "premium";
    }
    return column === "advisor" && props.canEditAdvisor ? "advisor" : null;
  };

  /** The next column in `step` direction that this breakpoint shows: hidden columns (`display: none`) are skipped. */
  const shownColumn = (from: number, step: 1 | -1) => {
    const shown = (col: number) => {
      const header = tableRef.current?.querySelector(`[data-cell="-1:${col}"]`)?.closest("th");
      return header == null || getComputedStyle(header).display !== "none";
    };
    for (let col = from + step; col >= 0 && col < colCount; col += step) {
      if (shown(col)) {
        return col;
      }
    }
    return focus.col;
  };

  const onGridKeyDown = (event: KeyboardEvent<HTMLTableElement>) => {
    if (editing !== null || event.target instanceof HTMLInputElement) {
      return;
    }
    const page = Math.max(1, Math.floor(window.innerHeight / ROW_PX[density]) - 2);
    const row = tableRows[focus.row]?.original;
    const keys: Record<string, () => void> = {
      ArrowDown: () => moveTo(focus.row + 1, focus.col),
      ArrowUp: () => moveTo(focus.row - 1, focus.col),
      ArrowRight: () => moveTo(focus.row, shownColumn(focus.col, 1)),
      ArrowLeft: () => moveTo(focus.row, shownColumn(focus.col, -1)),
      Home: () => (event.ctrlKey ? moveTo(0, 0) : moveTo(focus.row, 0)),
      End: () => (event.ctrlKey ? moveTo(tableRows.length - 1, shownColumn(colCount, -1)) : moveTo(focus.row, shownColumn(colCount, -1))),
      PageDown: () => moveTo(focus.row + page, focus.col),
      PageUp: () => moveTo(focus.row - page, focus.col),
      " ": () => toggleRow(focus.row, event.shiftKey),
      Escape: () => onSelectionChange({}),
      Enter: () => {
        const field = row === undefined ? null : editableField(row, columnAt(focus.col));
        if (row !== undefined && field !== null) {
          setEditing({ rowId: row.id, field });
        } else if (row !== undefined) {
          props.onOpen(row);
        }
      },
      F2: () => {
        const field = row === undefined ? null : editableField(row, columnAt(focus.col));
        if (row !== undefined && field !== null) {
          setEditing({ rowId: row.id, field });
        }
      },
    };
    if ((event.ctrlKey || event.metaKey) && event.key === "a" && selectable) {
      event.preventDefault();
      onSelectionChange(Object.fromEntries(tableRows.map((item) => [item.id, true])));
      return;
    }
    const action = keys[event.key];
    if (action !== undefined) {
      event.preventDefault();
      action();
    }
  };

  const tabStop = (row: number, col: number) => ((focus.row === -1 ? row === -1 && col === 0 : focus.row === row && focus.col === col) ? 0 : -1);

  const allSelected = selectable && tableRows.length > 0 && tableRows.every((row) => selection[row.id] === true);
  const someSelected = selectable && !allSelected && tableRows.some((row) => selection[row.id] === true);
  const day = (value: string | null) => (value === null ? "—" : formatDate(dateOf(value), locale));
  const paddingTop = hydrated ? (items[0]?.start ?? scrollMargin) - scrollMargin : 0;
  const paddingBottom = hydrated ? virtualizer.getTotalSize() - ((items.at(-1)?.start ?? 0) - scrollMargin + ROW_PX[density]) : 0;

  const renderCell = (row: PolicyRowDto, column: ColumnId) => {
    switch (column) {
      case "number":
        return <span className="font-mono">{row.policyNumber}</span>;
      case "client":
        return row.clientName;
      case "insurer":
        return (
          <span title={row.insurerName}>
            <span className="font-mono text-fg-muted">{row.insurerCode}</span>
            <span className="hidden min-[90rem]:inline"> {shortInsurerName(row.insurerName)}</span>
          </span>
        );
      case "product":
        return row.vehicleCount > 1 ? `${t(`products.${row.productLine}`)} · ${t("fleet", { count: row.vehicleCount })}` : t(`products.${row.productLine}`);
      case "advisor":
        return row.advisorName;
      case "premium":
        return formatMoneyMinor(row.premiumAnnualMinor, locale);
      case "notice":
        // Below 1440 px *Odeslat do* has no column of its own: a muted second line here (M11).
        return columns.includes("sendBy") && row.sendByDate !== null ? (
          <span className="flex flex-col items-end leading-none">
            <span>{day(row.noticeDeadline)}</span>
            <span className="mt-0.5 text-xs leading-none text-fg-muted min-[90rem]:hidden">{t("sendByLine", { date: day(row.sendByDate) })}</span>
          </span>
        ) : (
          day(row.noticeDeadline)
        );
      case "sendBy":
        return day(row.sendByDate);
      case "status":
        return row.status === "ended" && row.endDate !== null ? t("endedShort", { date: day(row.endDate) }) : t(`statuses.${row.status}`);
    }
  };

  return (
    <div className={`overflow-x-auto transition-opacity duration-(--k-dur-1) ${props.dimmed ? "opacity-60" : ""}`}>
      <table
        role="grid"
        aria-labelledby={props.labelledBy}
        aria-rowcount={props.total === null ? -1 : props.total + 1}
        aria-colcount={colCount}
        aria-multiselectable={selectable || undefined}
        aria-busy={props.dimmed || undefined}
        ref={tableRef}
        onKeyDown={onGridKeyDown}
        className="w-full border-separate border-spacing-0 text-base"
      >
        <thead>
          <tr aria-rowindex={1} className="h-(--k-row-compact)">
            {selectable ? (
              <th scope="col" className="sticky top-0 left-0 z-(--k-z-sticky) w-10 border-b border-line bg-sunken px-2">
                <label className={CHECK_HIT}>
                  <input
                    data-cell="-1:0"
                    tabIndex={tabStop(-1, 0)}
                    type="checkbox"
                    aria-label={t("selectLoaded")}
                    checked={allSelected}
                    onChange={() => onSelectionChange(allSelected ? {} : Object.fromEntries(tableRows.map((row) => [row.id, true])))}
                    aria-checked={someSelected ? "mixed" : allSelected}
                    className="size-4 accent-(--k-accent)"
                  />
                </label>
              </th>
            ) : null}
            {visible.map((column, index) => {
              const meta = COLUMN_META[column];
              const col = index + (selectable ? 1 : 0);
              const active = meta.sort !== null && meta.sort === props.sort;
              return (
                <th
                  key={column}
                  scope="col"
                  aria-sort={active ? (props.dir === "asc" ? "ascending" : "descending") : undefined}
                  className={`sticky top-0 z-(--k-z-sticky) border-b border-line bg-sunken px-2 text-xs font-medium text-fg-subtle ${meta.className} ${meta.numeric ? "text-right" : "text-left"} ${column === "number" ? (selectable ? "left-10" : "left-0") : ""}`}
                >
                  {meta.sort === null ? (
                    <span data-cell={`-1:${col}`} tabIndex={tabStop(-1, col)}>
                      {t(`columns.${column}`)}
                    </span>
                  ) : (
                    <button
                      type="button"
                      data-cell={`-1:${col}`}
                      tabIndex={tabStop(-1, col)}
                      onClick={() => props.onSort(meta.sort ?? "updated")}
                      className={`inline-flex min-h-6 items-center gap-1 ${meta.numeric ? "flex-row-reverse" : ""} hover:text-fg pointer-coarse:min-h-(--k-control-lg)`}
                    >
                      {t(`columns.${column}`)}
                      {active ? (
                        props.dir === "asc" ? (
                          <ArrowUp size={12} {...ICON} className="text-accent-text" />
                        ) : (
                          <ArrowDown size={12} {...ICON} className="text-accent-text" />
                        )
                      ) : null}
                    </button>
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody ref={bodyRef}>
          {paddingTop > 0 ? <tr aria-hidden style={{ height: paddingTop }} /> : null}
          {items.map((item) => {
            const tableRow = tableRows[item.index];
            if (tableRow === undefined) {
              return null;
            }
            const row = tableRow.original;
            const selected = tableRow.getIsSelected();
            const conflict = props.conflicts[row.id];
            return (
              <tr
                key={row.id}
                aria-rowindex={item.index + 2}
                aria-selected={selectable ? selected : undefined}
                onClick={(event) => {
                  if (event.target instanceof HTMLElement && event.target.closest("button, input, a") !== null) {
                    return;
                  }
                  if (event.shiftKey && selectable) {
                    toggleRow(item.index, true);
                  } else if (event.target instanceof HTMLElement && event.target.closest("[data-editable]") !== null) {
                    // A double-click edits this cell (03 §9.2): the panel opens only if no second click follows.
                    window.clearTimeout(openTimer.current);
                    if (event.detail <= 1) {
                      openTimer.current = window.setTimeout(() => props.onOpen(row), DOUBLE_CLICK_MS);
                    }
                  } else {
                    props.onOpen(row);
                  }
                }}
                className={`${ROW_CLASS[density]} cursor-default hover:bg-hover ${selected ? "bg-selected" : ""} ${row.status === "ended" ? "text-fg-muted" : "text-fg"}`}
              >
                {selectable ? (
                  <td role="gridcell" className={`sticky left-0 border-b border-line px-2 ${selected ? "bg-selected" : "bg-canvas"}`}>
                    <label className={CHECK_HIT}>
                      <input
                        data-cell={`${item.index}:0`}
                        tabIndex={tabStop(item.index, 0)}
                        type="checkbox"
                        aria-label={t("selectRow", { number: row.policyNumber })}
                        checked={selected}
                        onChange={(event) => toggleRow(item.index, (event.nativeEvent as MouseEvent).shiftKey)}
                        className="size-4 accent-(--k-accent)"
                      />
                    </label>
                  </td>
                ) : null}
                {visible.map((column, index) => {
                  const col = index + (selectable ? 1 : 0);
                  const meta = COLUMN_META[column];
                  const isEditing = editing?.rowId === row.id && editing.field === column;
                  return (
                    <td
                      key={column}
                      role="gridcell"
                      data-cell={`${item.index}:${col}`}
                      tabIndex={tabStop(item.index, col)}
                      onFocus={() => setFocus({ row: item.index, col })}
                      data-editable={editableField(row, column) === null ? undefined : ""}
                      onDoubleClick={() => {
                        const field = editableField(row, column);
                        if (field !== null) {
                          window.clearTimeout(openTimer.current);
                          setEditing({ rowId: row.id, field });
                        }
                      }}
                      className={`truncate border-b border-line px-2 ${meta.className} ${meta.numeric ? "text-right tabular-nums" : ""} ${column === "number" ? `sticky ${selectable ? "left-10" : "left-0"} ${selected ? "bg-selected" : "bg-canvas"}` : ""}`}
                    >
                      {isEditing && column === "premium" ? (
                        <PremiumEditor
                          value={row.premiumAnnualMinor}
                          onCancel={() => {
                            setEditing(null);
                            pendingFocus.current = true;
                          }}
                          onCommit={(minor) => {
                            setEditing(null);
                            pendingFocus.current = true;
                            props.onEdit(row, { field: "premium", premiumAnnualMinor: minor });
                          }}
                        />
                      ) : isEditing && column === "advisor" ? (
                        <AdvisorEditor
                          advisors={props.advisors}
                          currentId={row.advisorId}
                          onCancel={() => setEditing(null)}
                          onCommit={(advisor) => {
                            setEditing(null);
                            props.onEdit(row, { field: "advisor", advisor });
                          }}
                        />
                      ) : conflict !== undefined && conflict.mine.field === column ? (
                        <ConflictAnchor
                          conflict={conflict}
                          onKeepTheirs={() => props.onResolveConflict(row.id, "theirs")}
                          onOverwrite={() => props.onResolveConflict(row.id, "mine")}
                        >
                          {renderCell(row, column)}
                        </ConflictAnchor>
                      ) : (
                        renderCell(row, column)
                      )}
                    </td>
                  );
                })}
              </tr>
            );
          })}
          {paddingBottom > 0 ? <tr aria-hidden style={{ height: paddingBottom }} /> : null}
          {props.hasMore || props.loadState === "error" ? (
            <tr className="h-(--k-row-compact)">
              <td colSpan={colCount} className="px-2 text-sm text-fg-muted">
                {props.loadState === "error" ? (
                  <span className="flex items-center gap-2">
                    {t("loadMoreFailed")}
                    <button type="button" onClick={props.onLoadMore} className={buttonClasses("link")}>
                      {t("retry")}
                    </button>
                  </span>
                ) : (
                  <span role="status">{t("loadedMore", { loaded: rows.length })}</span>
                )}
              </td>
            </tr>
          ) : null}
        </tbody>
      </table>
    </div>
  );
}
