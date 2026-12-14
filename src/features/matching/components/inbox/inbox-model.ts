import type { GroupDto, InboxRowDto } from "../../server/inbox";

/**
 * The inbox list as pure functions (04-screens §6 keyboard model): the rows
 * the user can reach in order, moving the active row, toggling and extending
 * the selection, selecting a group. The component owns the state; these
 * decide what the next state is, so they are tested without a DOM.
 */

export interface ListGroup {
  group: GroupDto;
  rows: InboxRowDto[];
  /** Rows of the group not loaded yet. */
  remaining: number;
  nextAfter: string | null;
}

export interface FlatRow {
  row: InboxRowDto;
  groupKey: string;
}

export interface LoadedPage {
  rows: InboxRowDto[];
  nextAfter: string | null;
}

/** Each group's rows: the server's first page, the pages loaded since, minus rows hidden optimistically. */
export function listGroups(groups: readonly GroupDto[], pages: Readonly<Record<string, readonly LoadedPage[]>>, hidden: ReadonlySet<string>): ListGroup[] {
  return groups.flatMap((group) => {
    const loaded = pages[group.groupKey] ?? [];
    const all = [...group.rows, ...loaded.flatMap((page) => page.rows)];
    const rows = all.filter((row) => !hidden.has(row.id));
    const hiddenCount = all.length - rows.length;
    const count = group.count - hiddenCount;
    if (count <= 0) {
      return [];
    }
    const nextAfter = loaded.length === 0 ? group.nextAfter : (loaded.at(-1)?.nextAfter ?? null);
    return [{ group: { ...group, count }, rows, remaining: nextAfter === null ? 0 : Math.max(0, count - rows.length), nextAfter }];
  });
}

/** Reachable rows in screen order; rows of collapsed groups are skipped. */
export function flatten(groups: readonly ListGroup[], collapsed: ReadonlySet<string>): FlatRow[] {
  return groups.flatMap((entry) => (collapsed.has(entry.group.groupKey) ? [] : entry.rows.map((row) => ({ row, groupKey: entry.group.groupKey }))));
}

/** `j`/`k`: the row `delta` steps from the active one, clamped; the first row when nothing is active. */
export function moveActive(rows: readonly FlatRow[], activeId: string | null, delta: number): string | null {
  if (rows.length === 0) {
    return null;
  }
  const index = rows.findIndex((entry) => entry.row.id === activeId);
  if (index === -1) {
    return rows[0]?.row.id ?? null;
  }
  const next = Math.min(rows.length - 1, Math.max(0, index + delta));
  return rows[next]?.row.id ?? null;
}

/** `[`/`]`: the first row of the previous or next group that has rows. */
export function moveGroup(rows: readonly FlatRow[], activeId: string | null, delta: 1 | -1): string | null {
  const firsts = rows.filter((entry, index) => index === 0 || rows[index - 1]?.groupKey !== entry.groupKey);
  if (firsts.length === 0) {
    return null;
  }
  const activeGroup = rows.find((entry) => entry.row.id === activeId)?.groupKey;
  const index = firsts.findIndex((entry) => entry.groupKey === activeGroup);
  if (index === -1) {
    return firsts[0]?.row.id ?? null;
  }
  return firsts[Math.min(firsts.length - 1, Math.max(0, index + delta))]?.row.id ?? null;
}

export function toggle(selected: ReadonlySet<string>, id: string): Set<string> {
  const next = new Set(selected);
  if (next.has(id)) {
    next.delete(id);
  } else {
    next.add(id);
  }
  return next;
}

/** Shift+click / Shift+j/k: adds every row between the anchor and `id` (inclusive). */
export function extend(rows: readonly FlatRow[], selected: ReadonlySet<string>, anchorId: string | null, id: string): Set<string> {
  const to = rows.findIndex((entry) => entry.row.id === id);
  const from = anchorId === null ? -1 : rows.findIndex((entry) => entry.row.id === anchorId);
  if (to === -1) {
    return new Set(selected);
  }
  const start = from === -1 ? to : Math.min(from, to);
  const end = from === -1 ? to : Math.max(from, to);
  const next = new Set(selected);
  for (const entry of rows.slice(start, end + 1)) {
    next.add(entry.row.id);
  }
  return next;
}

/** Shift+x: selects the loaded rows of the active row's group, or clears them when all are selected (the screen then loads the rest of the group). */
export function toggleGroup(rows: readonly FlatRow[], selected: ReadonlySet<string>, groupKey: string): Set<string> {
  const ids = rows.filter((entry) => entry.groupKey === groupKey).map((entry) => entry.row.id);
  const next = new Set(selected);
  if (ids.every((id) => next.has(id))) {
    for (const id of ids) {
      next.delete(id);
    }
  } else {
    for (const id of ids) {
      next.add(id);
    }
  }
  return next;
}

/** Only ids still on screen count (rows leave after a refresh or an optimistic removal). */
export function visibleSelection(rows: readonly FlatRow[], selected: ReadonlySet<string>): InboxRowDto[] {
  return rows.filter((entry) => selected.has(entry.row.id)).map((entry) => entry.row);
}

export function sumMinor(rows: readonly InboxRowDto[]): number {
  return rows.reduce((sum, row) => sum + (row.amountMinor ?? 0), 0);
}

/** After rows leave, the active row becomes the next remaining one (or the previous at the end). */
export function nextAfterRemoval(rows: readonly FlatRow[], activeId: string | null, removed: ReadonlySet<string>): string | null {
  if (activeId === null || !removed.has(activeId)) {
    return activeId;
  }
  const index = rows.findIndex((entry) => entry.row.id === activeId);
  const after = rows.slice(index + 1).find((entry) => !removed.has(entry.row.id));
  const before = rows
    .slice(0, Math.max(0, index))
    .reverse()
    .find((entry) => !removed.has(entry.row.id));
  return (after ?? before)?.row.id ?? null;
}
