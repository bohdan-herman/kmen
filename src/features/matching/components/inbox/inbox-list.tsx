"use client";

import { Check, ChevronDown, ChevronRight, CircleDashed, CircleHelp, Copy, GitCompareArrows, ListChecks, Scale, Undo2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import type { MouseEvent } from "react";

import { formatCount, formatMoneyMinor } from "@/shared/format";
import { buttonClasses, ICON } from "@/shared/ui/styles";

import { ruleSentence } from "../../explain";
import type { InboxExceptionKind } from "../../schemas";
import type { InboxDto, InboxRowDto } from "../../server/inbox";
import { ClaimsMenu } from "./claims-menu";
import type { ListGroup } from "./inbox-model";

/**
 * The list pane (03 §10): sticky group headers with cause, count and money
 * at stake, then the group's rows (56 px, 72 px on phones). Rows are
 * `role="row"` in a multi-selectable grid; the keyboard model lives in the
 * screen, so this component only renders state and reports clicks.
 */

export const KIND_ICONS: Record<InboxExceptionKind, typeof CircleDashed> = {
  missing_payment: CircleDashed,
  amount_mismatch: Scale,
  unexpected_clawback: Undo2,
  unknown_policy: CircleHelp,
  suggested_match: GitCompareArrows,
  duplicate_line: Copy,
};

export function Kbd({ children, onAccent = false }: { children: string; onAccent?: boolean }) {
  return (
    <kbd
      className={
        onAccent ? "rounded-sm bg-accent-hover px-1 font-mono text-xs text-on-accent" : "hidden rounded-sm border border-line bg-sunken px-1 font-mono text-xs text-fg-subtle md:inline"
      }
    >
      {children}
    </kbd>
  );
}

interface InboxListProps {
  groups: ListGroup[];
  collapsed: ReadonlySet<string>;
  selected: ReadonlySet<string>;
  activeId: string | null;
  flashIds: ReadonlySet<string>;
  label: string;
  canManage: boolean;
  rematching: ReadonlySet<string>;
  /** Phones show checkboxes only in selection mode ("Vybrat"). */
  selectMode: boolean;
  onToggleGroup: (groupKey: string) => void;
  onRow: (id: string, event: MouseEvent) => void;
  onCheck: (id: string, event: MouseEvent) => void;
  onRule: (group: ListGroup) => void;
  onMore: (group: ListGroup) => void;
  /** The period's claims, exported from the missing-payment group header (04 §6). */
  claims: InboxDto["claims"];
  claimsHref: (insurerId: string) => string;
}

function GroupTitle({ entry }: { entry: ListGroup }) {
  const t = useTranslations("Inbox");
  const { group } = entry;
  if (group.rule !== null) {
    return <>{t("groups.rule", { insurer: group.insurerName ?? "" })}</>;
  }
  return <>{t(`groups.${group.kind}`)}</>;
}

function Row({
  row,
  active,
  checked,
  flash,
  selectMode,
  onRow,
  onCheck,
}: { row: InboxRowDto; active: boolean; checked: boolean; flash: boolean } & Pick<InboxListProps, "onRow" | "onCheck" | "selectMode">) {
  const t = useTranslations("Inbox");
  const locale = useLocale();
  const tone = flash ? "bg-danger-subtle" : checked ? "md:bg-selected" : active ? "xl:bg-canvas" : "hover:bg-hover";
  return (
    <div
      role="row"
      id={`exception-${row.id}`}
      aria-selected={checked}
      aria-current={active ? "true" : undefined}
      data-testid="inbox-row"
      onClick={(event) => onRow(row.id, event)}
      className={`relative grid cursor-default items-center gap-x-3 border-b border-line px-4 py-3 md:h-(--k-row-inbox) md:grid-cols-[16px_minmax(0,1fr)_auto] md:py-0 ${selectMode ? "grid-cols-[16px_minmax(0,1fr)_auto]" : "grid-cols-[minmax(0,1fr)_auto]"} ${tone}`}
    >
      {active ? <span aria-hidden className="absolute inset-y-0 left-0 hidden w-0.5 bg-accent xl:block" /> : null}
      <span role="gridcell" className={selectMode ? "block" : "hidden md:block"}>
        <span
          aria-hidden
          onClick={(event) => {
            event.stopPropagation();
            onCheck(row.id, event);
          }}
          className={`grid size-4 place-items-center rounded-sm border ${checked ? "border-accent bg-accent text-on-accent" : "border-control bg-raised"}`}
        >
          {checked ? <Check size={12} {...ICON} /> : null}
        </span>
      </span>
      <span role="gridcell" className="min-w-0">
        <span className={`block truncate text-base text-fg ${active ? "xl:font-medium" : ""}`}>{row.clientName ?? t("unknownClient")}</span>
        <span className="block truncate text-sm text-fg-muted">
          <span className="font-mono">{row.policyNumber ?? "—"}</span>
          {row.productLine === null ? null : <span className="hidden md:inline"> · {t(`products.${row.productLine}`)}</span>}
        </span>
        <span className="mt-0.5 block truncate text-xs text-fg-subtle md:hidden">
          {[row.advisorInitials, row.assigneeName === null ? null : t("assignedTo", { name: row.assigneeName })].filter((part) => part !== null).join(" · ")}
        </span>
      </span>
      <span role="gridcell" className="self-start text-right md:self-center">
        <span className="block text-base whitespace-nowrap text-fg tabular-nums">{row.amountMinor === null ? "—" : formatMoneyMinor(row.amountMinor, locale)}</span>
        <span className="block text-xs text-fg-subtle">
          <span className="font-mono">{row.insurerCode}</span>
          {row.advisorInitials === null ? null : <span className="hidden md:inline"> · {row.advisorInitials}</span>}
        </span>
      </span>
    </div>
  );
}

export function InboxList(props: InboxListProps) {
  const t = useTranslations("Inbox");
  const tl = useTranslations("Lines");
  const locale = useLocale();
  const total = props.groups.reduce((sum, entry) => sum + entry.group.count, 0);
  const firstMissing = props.groups.find((entry) => entry.group.kind === "missing_payment");
  return (
    // Focus stays on the grid; the active row is its active descendant (the keys are the screen's, 04-screens §6).
    <div
      role="grid"
      tabIndex={0}
      aria-label={props.label}
      aria-rowcount={total}
      aria-multiselectable="true"
      aria-activedescendant={props.activeId === null ? undefined : `exception-${props.activeId}`}
      data-inbox-grid
      className="bg-sunken pb-20 md:pb-16"
    >
      {props.groups.map((entry) => {
        const { group } = entry;
        const Icon = KIND_ICONS[group.kind];
        const isCollapsed = props.collapsed.has(group.groupKey);
        const rematching = props.rematching.has(group.groupKey);
        return (
          <div key={group.groupKey} role="rowgroup" data-testid="inbox-group" data-group-key={group.groupKey}>
            <div role="row" className="sticky top-0 z-(--k-z-sticky) border-b border-line bg-sunken">
              {/* One header cell holds the title line and the rule line: a row may contain only cells. */}
              <div role="columnheader">
                <div className="flex h-10 items-center gap-2 px-3 md:px-4">
                  <button
                    type="button"
                    aria-expanded={!isCollapsed}
                    aria-label={isCollapsed ? t("expand") : t("collapse")}
                    onClick={() => props.onToggleGroup(group.groupKey)}
                    className={buttonClasses("ghost", "icon-sm")}
                  >
                    {isCollapsed ? <ChevronRight size={16} {...ICON} /> : <ChevronDown size={16} {...ICON} />}
                  </button>
                  <Icon size={16} {...ICON} className="hidden shrink-0 text-fg-muted md:block" />
                  {/* 80 px (about 10 characters) of the title stay before it truncates (M9 re-check m5). */}
                  <span className="min-w-20 truncate text-sm font-medium text-fg">
                    <GroupTitle entry={entry} />
                  </span>
                  <span className="shrink-0 text-sm text-fg-subtle tabular-nums" data-testid="group-count">
                    {formatCount(group.count, locale)}
                  </span>
                  {group.moneyMinor === null || group.moneyMinor === 0 ? null : (
                    <span className={`ml-auto shrink-0 text-sm tabular-nums ${group.moneyMinor < 0 ? "text-danger-text" : "text-fg-muted"}`}>
                      {group.kind === "missing_payment"
                        ? t("groupMissing", { amount: formatMoneyMinor(-group.moneyMinor, locale) })
                        : t("groupDelta", { amount: formatMoneyMinor(group.moneyMinor, locale) })}
                    </span>
                  )}
                  {group.kind === "missing_payment" && entry === firstMissing ? <ClaimsMenu claims={props.claims} href={props.claimsHref} iconOnly /> : null}
                </div>
                {group.rule === null ? null : (
                  <div className="flex items-center gap-3 px-3 pb-2.5 pl-9 md:px-4 md:pl-10">
                    <span className="flex min-w-0 flex-1 items-start gap-1.5 text-sm text-fg-muted md:items-center">
                      <ListChecks size={16} {...ICON} className="mt-px shrink-0 text-accent-text md:mt-0" />
                      <span className="md:truncate">
                        {t("ruleLine", {
                          rules: group.rule.rules.map((rule) => tl(ruleSentence(rule).key, ruleSentence(rule).values)).join(", "),
                          count: group.count,
                        })}
                      </span>
                    </span>
                    {rematching ? (
                      <span role="status" className="shrink-0 text-sm text-fg-muted">
                        {t("rematching")}
                      </span>
                    ) : props.canManage ? (
                      <button type="button" onClick={() => props.onRule(entry)} className={`${buttonClasses("secondary", "sm")} pointer-coarse:h-(--k-control-lg)`}>
                        {t("createRule")} <Kbd>R</Kbd>
                      </button>
                    ) : null}
                  </div>
                )}
              </div>
            </div>
            {isCollapsed
              ? null
              : entry.rows.map((row) => (
                  <Row
                    key={row.id}
                    row={row}
                    active={row.id === props.activeId}
                    checked={props.selected.has(row.id)}
                    flash={props.flashIds.has(row.id)}
                    selectMode={props.selectMode}
                    onRow={props.onRow}
                    onCheck={props.onCheck}
                  />
                ))}
            {isCollapsed || entry.remaining === 0 ? null : (
              <div role="row">
                <button
                  type="button"
                  role="gridcell"
                  onClick={() => props.onMore(entry)}
                  className="flex h-10 w-full items-center gap-2 border-b border-line px-4 text-sm font-medium text-accent-text hover:bg-hover pointer-coarse:h-(--k-control-lg) md:pl-11"
                >
                  <ChevronDown size={16} {...ICON} />
                  {t("showAll", { count: formatCount(group.count, locale) })}
                  <span className="font-normal text-fg-subtle">{t("showMore", { count: formatCount(entry.remaining, locale) })}</span>
                </button>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
