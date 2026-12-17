"use client";

import type { RowSelectionState } from "@tanstack/react-table";
import { Columns3, Expand, RotateCw, Search, X } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { type FormEvent, type ReactNode, useCallback, useState, useTransition } from "react";
import { Button, Checkbox, Menu, MenuItem, MenuTrigger, Popover, ToggleButton, ToggleButtonGroup } from "react-aria-components";

import { dateOf } from "@/shared/calendar-day";
import { formatDate, formatMoneyMinor } from "@/shared/format";
import { AppDialog } from "@/shared/ui/dialog";
import { ITEM, MenuEntry, MenuPopover, POPOVER } from "@/shared/ui/menu";
import { buttonClasses, ICON, INPUT_CLASSES } from "@/shared/ui/styles";
import { useOnline } from "@/shared/ui/use-online";

import {
  BOOK_COLUMNS,
  BULK_MAX,
  type BookColumn,
  type BookFilter,
  type BookSort,
  bookFilterSchema,
  bookSearchParams,
  DEFAULT_BOOK_FILTER,
  PRODUCT_LINES,
  RENEWAL_WINDOWS,
} from "../schemas";
import { bookTotalsAction, bulkAssignAdvisorAction, editPolicyInlineAction, loadBookPageAction, policyDetailAction } from "../server/actions";
import type { AdvisorOptionDto, BookOptionsDto, PolicyDetailDto } from "../server/detail";
import type { BookPageDto, BookTotalsDto, PolicyRowDto } from "../server/query";
import type { SavedViewDto } from "../server/views";
import { BookTable, type InlineEditRequest } from "./book-table";
import { DEFAULT_COLUMNS } from "./columns";
import { FilterMenu } from "./filter-menu";
import type { RowConflict } from "./inline-cells";
import { PolicyDetail } from "./policy-detail";
import { SaveViewDialog, ViewPicker } from "./saved-views";
import { type StatusMessage, StatusLine, useStatusLine } from "./status-line";

interface BookScreenProps {
  orgId: string;
  role: "owner" | "manager" | "advisor";
  filter: BookFilter;
  /** The saved view the URL names, if it still exists. */
  activeViewId: string | null;
  initial: BookPageDto | null;
  totals: BookTotalsDto | null;
  options: BookOptionsDto;
  views: SavedViewDto[];
  /** First run: *Nová smlouva* and the sample office, through the overview's sandbox action (M9 review M14); the page composes them. */
  firstRunActions: ReactNode;
}

type LoadState = "idle" | "loading" | "error";
type DetailState = { id: string; state: "loading" | "error" | "not_found" } | { id: string; state: "ready"; policy: PolicyDetailDto };

function filterKey(filter: BookFilter): string {
  return bookSearchParams(filter).toString();
}

/** The active filters as chips (04 §7: *Výpověď ≤ 30 dní ✕ · Poradce: Tomáš Krejčí ✕*). */
function useFilterChips(filter: BookFilter, options: BookOptionsDto) {
  const t = useTranslations("Book");
  const chips: { key: string; label: string; clear: Partial<BookFilter> }[] = [];
  if (filter.q !== "") {
    chips.push({ key: "q", label: `„${filter.q}“`, clear: { q: "" } });
  }
  if (filter.window !== null) {
    chips.push({ key: "window", label: t("windowOption", { days: filter.window }), clear: { window: null } });
  }
  for (const id of filter.insurer) {
    const insurer = options.insurers.find((item) => item.id === id);
    chips.push({ key: `i-${id}`, label: `${t("filterInsurer")}: ${insurer?.shortCode ?? "?"}`, clear: { insurer: filter.insurer.filter((item) => item !== id) } });
  }
  for (const id of filter.advisor) {
    const advisor = options.advisors.find((item) => item.id === id);
    chips.push({ key: `a-${id}`, label: `${t("filterAdvisor")}: ${advisor?.name ?? "?"}`, clear: { advisor: filter.advisor.filter((item) => item !== id) } });
  }
  for (const product of filter.product) {
    chips.push({ key: `p-${product}`, label: t(`products.${product}`), clear: { product: filter.product.filter((item) => item !== product) } });
  }
  if (filter.status !== "active") {
    chips.push({ key: "status", label: t(`statusFilter.${filter.status ?? "all"}`), clear: { status: "active" } });
  }
  return chips;
}

/**
 * The book of business (04-screens §7, US-30): saved views, search, filters
 * in the URL (the server renders the first page and the totals), the
 * virtualised grid with infinite keyset pages, inline edit with version
 * conflicts, bulk assign for managers, the detail in a side panel, and cards
 * on phones.
 */
export function BookScreen(props: BookScreenProps) {
  const { orgId, filter, options } = props;
  const t = useTranslations("Book");
  const tc = useTranslations("Common");
  const locale = useLocale();
  const router = useRouter();
  const pathname = usePathname();
  const online = useOnline();
  const [pending, startTransition] = useTransition();
  const [status, setStatus] = useStatusLine();
  const isManager = props.role !== "advisor";

  const activeView = props.views.find((view) => view.id === props.activeViewId) ?? null;
  const [columns, setColumns] = useState<readonly BookColumn[]>(activeView?.state.columns ?? (filter.status === "active" ? DEFAULT_COLUMNS : [...DEFAULT_COLUMNS, "status"]));
  const [density, setDensity] = useState<"compact" | "comfortable">(activeView?.state.density ?? "compact");

  // Pages for the current filter; a new filter (new server render) starts over.
  const key = filterKey(filter);
  const [loaded, setLoaded] = useState({ key, rows: props.initial?.rows ?? [], cursor: props.initial?.nextCursor ?? null, state: "idle" as LoadState });
  if (loaded.key !== key) {
    setLoaded({ key, rows: props.initial?.rows ?? [], cursor: props.initial?.nextCursor ?? null, state: "idle" });
  }
  const [totals, setTotals] = useState({ key, value: props.totals });
  if (totals.key !== key) {
    setTotals({ key, value: props.totals });
  }
  const [selection, setSelection] = useState<RowSelectionState>({});
  const [conflicts, setConflicts] = useState<Record<string, RowConflict>>({});
  const [detail, setDetail] = useState<DetailState | null>(null);
  const [query, setQuery] = useState(filter.q);
  const [saveOpen, setSaveOpen] = useState(false);

  const navigate = (next: BookFilter, viewId: string | null = null) => {
    const params = bookSearchParams(next);
    if (viewId !== null) {
      params.set("view", viewId);
    }
    setSelection({});
    startTransition(() => router.push(`${pathname}?${params.toString()}`, { scroll: false }));
  };
  const update = (patch: Partial<BookFilter>) => navigate({ ...filter, ...patch });

  const replaceRow = (row: PolicyRowDto) => setLoaded((current) => ({ ...current, rows: current.rows.map((item) => (item.id === row.id ? row : item)) }));

  const loadMore = useCallback(() => {
    if (loaded.cursor === null) {
      return;
    }
    const cursor = loaded.cursor;
    setLoaded((current) => ({ ...current, state: "loading" }));
    void loadBookPageAction(orgId, filter, cursor).then(
      (result) =>
        setLoaded((current) =>
          current.key !== key
            ? current
            : result.ok
              ? { key, rows: [...current.rows, ...result.value.rows], cursor: result.value.nextCursor, state: "idle" }
              : { ...current, state: "error" },
        ),
      () => setLoaded((current) => ({ ...current, state: "error" })),
    );
  }, [loaded.cursor, orgId, filter, key]);

  const retryTotals = () => {
    void bookTotalsAction(orgId, filter).then((result) => setTotals({ key, value: result.ok ? result.value : null }));
  };

  const openDetail = (row: PolicyRowDto) => {
    setDetail({ id: row.id, state: "loading" });
    void policyDetailAction(orgId, row.id).then(
      (result) =>
        setDetail((current) =>
          current?.id !== row.id ? current : result.ok ? { id: row.id, state: "ready", policy: result.value } : { id: row.id, state: result.code === "NOT_FOUND" ? "not_found" : "error" },
        ),
      () => setDetail((current) => (current?.id === row.id ? { id: row.id, state: "error" } : current)),
    );
  };

  const sendEdit = async (row: PolicyRowDto, edit: InlineEditRequest, version: number) => {
    const optimistic = edit.field === "premium" ? { ...row, premiumAnnualMinor: edit.premiumAnnualMinor } : { ...row, advisorId: edit.advisor.id, advisorName: edit.advisor.name };
    replaceRow(optimistic);
    const input = edit.field === "premium" ? { id: row.id, version, field: "premium", premiumAnnualMinor: edit.premiumAnnualMinor } : { id: row.id, version, field: "advisor", advisorId: edit.advisor.id };
    const result = await editPolicyInlineAction(orgId, input).catch(() => null);
    if (result?.ok === true) {
      replaceRow(result.value);
      setStatus({ tone: "success", text: t("inline.saved") });
      return;
    }
    if (result !== null && result.code === "VERSION_CONFLICT" && "current" in result) {
      replaceRow(result.current);
      const mine = edit.field === "premium" ? { field: "premium" as const, premiumAnnualMinor: edit.premiumAnnualMinor } : { field: "advisor" as const, advisorId: edit.advisor.id, advisorName: edit.advisor.name };
      setConflicts((current) => ({ ...current, [row.id]: { current: result.current, changedBy: result.changedBy, mine } }));
      return;
    }
    replaceRow(row);
    setStatus({ tone: "error", text: t("inline.failed") });
  };

  const resolveConflict = (rowId: string, choice: "theirs" | "mine") => {
    const conflict = conflicts[rowId];
    setConflicts((current) => Object.fromEntries(Object.entries(current).filter(([id]) => id !== rowId)));
    if (conflict === undefined || choice === "theirs") {
      return;
    }
    const advisor: AdvisorOptionDto = conflict.mine.field === "advisor" ? { id: conflict.mine.advisorId, name: conflict.mine.advisorName } : { id: "", name: "" };
    const edit: InlineEditRequest = conflict.mine.field === "premium" ? { field: "premium", premiumAnnualMinor: conflict.mine.premiumAnnualMinor } : { field: "advisor", advisor };
    void sendEdit(conflict.current, edit, conflict.current.version);
  };

  const selectedIds = Object.keys(selection).filter((id) => selection[id] === true);
  const assign = async (advisor: AdvisorOptionDto, ids: readonly string[], undoable: boolean) => {
    const before = loaded.rows.filter((row) => ids.includes(row.id));
    const result = await bulkAssignAdvisorAction(orgId, { policyIds: ids, advisorId: advisor.id }).catch(() => null);
    if (result?.ok !== true) {
      setStatus({ tone: "error", text: t("bulk.failed") });
      return;
    }
    setLoaded((current) => ({
      ...current,
      rows: current.rows.map((row) => (ids.includes(row.id) ? { ...row, advisorId: advisor.id, advisorName: advisor.name, version: row.version + 1 } : row)),
    }));
    setSelection({});
    const message: StatusMessage = { tone: "success", text: t("bulk.done", { count: result.value.updated, name: advisor.name }) };
    if (undoable) {
      message.action = {
        label: t("bulk.undo"),
        run: () => {
          // Undo: one bulk statement per previous advisor of the loaded rows.
          const groups = Map.groupBy(before, (row) => row.advisorId);
          for (const [advisorId, rows] of groups) {
            const previous = { id: advisorId, name: rows[0]?.advisorName ?? "" };
            void assign(previous, rows.map((row) => row.id), false);
          }
        },
      };
    }
    setStatus(message);
  };

  const chips = useFilterChips(filter, options);
  const total = totals.value?.count ?? null;
  const rows = loaded.rows;
  const isDefaultFilter = chips.length === 0;
  const firstRun = props.initial !== null && rows.length === 0 && isDefaultFilter && total === 0;
  const noResults = props.initial !== null && rows.length === 0 && !isDefaultFilter;
  const day = (value: string | null) => (value === null ? "—" : formatDate(dateOf(value), locale));
  const onSearch = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    update({ q: query.trim() });
  };

  const insurerOptions = options.insurers.map((insurer) => ({ id: insurer.id, label: `${insurer.shortCode} ${insurer.name}` }));
  const advisorOptions = options.advisors.map((advisor) => ({ id: advisor.id, label: advisor.name }));
  const productOptions = PRODUCT_LINES.map((product) => ({ id: product, label: t(`products.${product}`) }));
  const statusOptions = (["active", "ended", "all"] as const).map((id) => ({ id, label: t(`statusFilter.${id}`) }));
  const windowOptions = RENEWAL_WINDOWS.map((days) => ({ id: String(days), label: t("windowOption", { days }) }));

  const filters = (
    <>
      <FilterMenu label={t("filterInsurer")} options={insurerOptions} selected={filter.insurer} onChange={(insurer) => update({ insurer })} />
      {isManager ? <FilterMenu label={t("filterAdvisor")} options={advisorOptions} selected={filter.advisor} onChange={(advisor) => update({ advisor })} /> : null}
      <FilterMenu label={t("filterProduct")} options={productOptions} selected={filter.product} onChange={(product) => update({ product: product.filter((item) => PRODUCT_LINES.some((line) => line === item)) as BookFilter["product"] })} />
      <FilterMenu
        label={t("filterStatus")}
        single
        options={statusOptions}
        selected={[filter.status ?? "all"]}
        onChange={(next) => update({ status: next[0] === "ended" ? "ended" : next[0] === "all" ? null : "active" })}
      />
      <FilterMenu
        label={t("filterWindow")}
        single
        options={windowOptions}
        selected={filter.window === null ? [] : [String(filter.window)]}
        onChange={(next) => {
          const days = RENEWAL_WINDOWS.find((value) => String(value) === next[0]) ?? null;
          update({ window: days, ...(days === null ? {} : { sort: "notice" as const, dir: "asc" as const }) });
        }}
      />
    </>
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <h1 id="book-title" className="mr-2 text-xl font-semibold">
            {t("title")}
          </h1>
          <ViewPicker
            orgId={orgId}
            views={props.views}
            activeViewId={props.activeViewId}
            onApply={(view) => {
              if (view === null) {
                navigate(DEFAULT_BOOK_FILTER);
                setColumns(DEFAULT_COLUMNS);
                setDensity("compact");
                return;
              }
              setColumns(view.state.columns);
              setDensity(view.state.density);
              // The filter schema strips the view-only keys (columns, density).
              navigate(bookFilterSchema.parse(view.state), view.id);
            }}
            onSaveRequest={() => setSaveOpen(true)}
            onStatus={setStatus}
          />
          <form role="search" onSubmit={onSearch} className="relative w-full md:w-64">
            <Search size={16} {...ICON} className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-fg-subtle" />
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              aria-label={t("search")}
              placeholder={t("searchPlaceholder")}
              maxLength={100}
              className={`${INPUT_CLASSES} pl-8`}
            />
          </form>
          <div className="hidden flex-wrap items-center gap-1 md:flex">{filters}</div>
          <div className="md:hidden">
            <MenuTrigger>
              <Button className={buttonClasses("secondary", "md")}>{chips.length === 0 ? t("filters") : t("filtersCount", { count: chips.length })}</Button>
              <Popover placement="bottom start" offset={4} className={`${POPOVER} flex flex-col gap-1 p-2`}>
                <div className="flex flex-col items-start gap-1">{filters}</div>
              </Popover>
            </MenuTrigger>
          </div>
          <Link href={`/app/${orgId}/book/new`} className={`${buttonClasses("primary")} md:ml-auto`}>
            {t("newPolicy")}
          </Link>
        </div>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
          <span className="text-fg-muted tabular-nums">
            {total === null ? (
              <span className="inline-flex items-center gap-1">
                {t("countUnknown")}
                <button type="button" onClick={retryTotals} aria-label={t("countRetry")} className={buttonClasses("ghost", "icon-sm")}>
                  <RotateCw size={14} {...ICON} />
                </button>
              </span>
            ) : (
              // Matching policies, not loaded rows (03 §26, M9 review m16): the loader row says how many are loaded.
              t("count", { total })
            )}
          </span>
          {chips.map((chip) => (
            <span key={chip.key} className="inline-flex items-center gap-1 rounded-sm bg-fill px-1.5 py-0.5 text-fg">
              {chip.label}
              <button
                type="button"
                aria-label={t("clearFilter", { name: chip.label })}
                onClick={() => update(chip.clear)}
                className="-my-1 -mr-1 grid size-6 place-items-center rounded-sm text-fg-muted hover:bg-hover hover:text-fg pointer-coarse:size-(--k-control-lg)"
              >
                <X size={12} {...ICON} />
              </button>
            </span>
          ))}
          {chips.length > 1 ? (
            <button type="button" onClick={() => navigate({ ...DEFAULT_BOOK_FILTER, sort: filter.sort, dir: filter.dir })} className={`${buttonClasses("link")} min-h-(--k-control-sm)`}>
              {t("clearFilters")}
            </button>
          ) : null}
          <div className="ml-auto hidden items-center gap-2 md:flex">
            <ToggleButtonGroup
              aria-label={t("density")}
              selectionMode="single"
              disallowEmptySelection
              selectedKeys={[density]}
              onSelectionChange={(keys) => setDensity([...keys][0] === "comfortable" ? "comfortable" : "compact")}
              className="flex rounded-md border border-control"
            >
              {(["compact", "comfortable"] as const).map((id) => (
                <ToggleButton key={id} id={id} className="h-(--k-control-sm) px-2 text-sm text-fg-muted data-selected:bg-selected data-selected:text-fg">
                  {t(`densities.${id}`)}
                </ToggleButton>
              ))}
            </ToggleButtonGroup>
            <MenuTrigger>
              <Button className={buttonClasses("ghost", "sm")}>
                <Columns3 size={16} {...ICON} />
                {t("columnsMenu")}
              </Button>
              <Popover placement="bottom end" offset={4} className={POPOVER}>
                <Menu
                  aria-label={t("columnsMenu")}
                  selectionMode="multiple"
                  selectedKeys={new Set(columns)}
                  onSelectionChange={(keys) => setColumns(keys === "all" ? BOOK_COLUMNS : BOOK_COLUMNS.filter((column) => keys.has(column)))}
                  className="flex flex-col outline-none"
                >
                  {BOOK_COLUMNS.map((column) => (
                    <MenuItem key={column} id={column} className={ITEM}>
                      {({ isSelected }) => (
                        <Checkbox isSelected={isSelected} isReadOnly excludeFromTabOrder className="flex items-center gap-2">
                          <span aria-hidden className={`size-4 rounded-xs border border-control ${isSelected ? "bg-accent" : ""}`} />
                          {t(`columns.${column}`)}
                        </Checkbox>
                      )}
                    </MenuItem>
                  ))}
                </Menu>
              </Popover>
            </MenuTrigger>
          </div>
        </div>
        <StatusLine message={status} />
      </div>

      {isManager && selectedIds.length > 0 ? (
        <div role="region" aria-label={t("bulk.label")} className="sticky top-(--k-topbar) z-(--k-z-bulkbar) flex flex-wrap items-center gap-2 rounded-md bg-raised p-2 shadow-popover xl:top-0">
          <span className="text-sm font-medium">{t("bulk.selected", { count: selectedIds.length })}</span>
          <MenuTrigger>
            <Button isDisabled={!online || selectedIds.length > BULK_MAX} className={buttonClasses("primary", "sm")}>
              {t("bulk.assign")}
            </Button>
            <MenuPopover label={t("bulk.assign")}>
              {options.advisors.map((advisor) => (
                <MenuEntry key={advisor.id} id={advisor.id} onAction={() => void assign(advisor, selectedIds, true)}>
                  {advisor.name}
                </MenuEntry>
              ))}
            </MenuPopover>
          </MenuTrigger>
          {selectedIds.length > BULK_MAX ? <span className="text-sm text-warning-text">{t("bulk.tooMany", { max: BULK_MAX })}</span> : null}
          <Button onPress={() => setSelection({})} className={buttonClasses("ghost", "sm")}>
            {t("bulk.clear")}
          </Button>
        </div>
      ) : null}

      {props.initial === null ? (
        <div role="alert" className="flex items-center gap-2 rounded-md bg-danger-subtle p-3 text-sm text-danger-text">
          {t("tableError")}
          <button type="button" onClick={() => startTransition(() => router.refresh())} className={buttonClasses("link")}>
            {tc("retry")}
          </button>
        </div>
      ) : firstRun ? (
        <div className="flex max-w-prose flex-col items-start gap-3 py-8">
          <p className="text-md font-semibold">{t("empty.title")}</p>
          <p className="text-sm text-fg-muted">{t("empty.body")}</p>
          {props.firstRunActions}
        </div>
      ) : noResults ? (
        <div className="flex max-w-prose flex-col gap-2 py-8">
          <p className="text-md font-semibold">{t("noResults.title", { filters: chips.map((chip) => chip.label).join(", ") })}</p>
          <p className="text-sm text-fg-muted">{t("noResults.hint")}</p>
          <button type="button" onClick={() => navigate({ ...DEFAULT_BOOK_FILTER })} className={`${buttonClasses("link")} min-h-(--k-control-sm) self-start`}>
            {t("clearFilters")}
          </button>
        </div>
      ) : (
        <div className="flex gap-4">
          <div className="hidden min-w-0 flex-1 md:block">
            <BookTable
              labelledBy="book-title"
              rows={rows}
              total={total}
              columns={columns}
              density={density}
              sort={filter.sort}
              dir={filter.dir}
              onSort={(sort: BookSort) => update({ sort, dir: filter.sort === sort && filter.dir === "asc" ? "desc" : "asc" })}
              selectable={isManager}
              selection={selection}
              onSelectionChange={setSelection}
              onOpen={openDetail}
              canEdit={online}
              canEditAdvisor={isManager}
              advisors={options.advisors}
              onEdit={(row, edit) => void sendEdit(row, edit, row.version)}
              conflicts={conflicts}
              onResolveConflict={resolveConflict}
              hasMore={loaded.cursor !== null}
              loadState={loaded.state}
              onLoadMore={loadMore}
              dimmed={pending}
            />
          </div>
          <ul className={`flex min-w-0 flex-1 flex-col gap-2 md:hidden ${pending ? "opacity-60" : ""}`}>
            {rows.map((row) => (
              <li key={row.id}>
                <Link href={`/app/${orgId}/book/${row.id}`} className={`flex flex-col gap-0.5 rounded-md border border-line bg-raised p-3 ${row.status === "ended" ? "text-fg-muted" : ""}`}>
                  <span className="text-md font-medium">{row.clientName}</span>
                  <span className="font-mono text-sm break-all">{row.policyNumber}</span>
                  <span className="text-sm text-fg-muted">
                    {row.insurerCode} · {t(`products.${row.productLine}`)} · <span className="tabular-nums">{formatMoneyMinor(row.premiumAnnualMinor, locale)}</span>
                  </span>
                  {row.noticeDeadline === null ? null : (
                    <span className="text-sm">
                      {t("columns.notice")} {day(row.noticeDeadline)} · {t("columns.sendBy")} {day(row.sendByDate)}
                    </span>
                  )}
                </Link>
              </li>
            ))}
            {loaded.cursor === null && loaded.state !== "error" ? null : (
              <li>
                <button type="button" onClick={loadMore} disabled={loaded.state === "loading"} className={`${buttonClasses("secondary", "lg")} w-full`}>
                  {loaded.state === "error" ? t("retry") : t("loadingMore", { count: 100 })}
                </button>
              </li>
            )}
          </ul>
          {detail === null ? null : (
            <aside aria-label={t("detail.panel")} className="sticky top-0 hidden max-h-dvh w-full max-w-detail shrink-0 overflow-y-auto border-l border-line pl-4 xl:block">
              <DetailBody orgId={orgId} detail={detail} onClose={() => setDetail(null)} />
            </aside>
          )}
        </div>
      )}

      {detail === null ? null : (
        <div className="xl:hidden">
          <AppDialog title={t("detail.panel")} closeLabel={tc("close")} isOpen onOpenChange={(open) => (open ? undefined : setDetail(null))} size="lg">
            <DetailBody orgId={orgId} detail={detail} onClose={() => setDetail(null)} />
          </AppDialog>
        </div>
      )}

      {totals.value === null || rows.length === 0 ? null : (
        <p className="text-sm text-fg-muted tabular-nums">{t("footer", { count: totals.value.count, premium: formatMoneyMinor(totals.value.premiumMinor, locale) })}</p>
      )}

      <SaveViewDialog
        orgId={orgId}
        isOpen={saveOpen}
        onOpenChange={setSaveOpen}
        state={{ ...filter, columns: [...columns], density }}
        defaultName={activeView?.isMine === true ? activeView.name : ""}
        onSaved={(id) => {
          setStatus({ tone: "success", text: t("views.saved") });
          navigate(filter, id);
        }}
      />
    </div>
  );
}

function DetailBody({ orgId, detail, onClose }: { orgId: string; detail: DetailState; onClose: () => void }) {
  const t = useTranslations("Book");
  const tc = useTranslations("Common");
  if (detail.state === "loading") {
    return (
      <p role="status" className="py-4 text-sm text-fg-muted">
        {tc("loading")}…
      </p>
    );
  }
  if (detail.state !== "ready") {
    return <p className="py-4 text-sm text-fg-muted">{detail.state === "not_found" ? t("detail.notFound") : t("detail.loadFailed")}</p>;
  }
  return (
    <PolicyDetail
      orgId={orgId}
      policy={detail.policy}
      actions={
        <>
          <Link href={`/app/${orgId}/book/${detail.id}/edit`} className={buttonClasses("secondary", "sm")}>
            {t("detail.edit")}
          </Link>
          <Link href={`/app/${orgId}/book/${detail.id}`} className={buttonClasses("ghost", "sm")}>
            <Expand size={14} {...ICON} />
            {t("detail.openPage")}
          </Link>
          <Button onPress={onClose} className={`${buttonClasses("ghost", "sm")} hidden xl:inline-flex`}>
            {tc("close")}
          </Button>
        </>
      }
    />
  );
}
