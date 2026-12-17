import { describe, expect, it } from "vitest";

import {
  extend,
  flatten,
  listGroups,
  moveActive,
  moveGroup,
  nextAfterRemoval,
  sumMinor,
  toggle,
  toggleGroup,
  visibleSelection,
} from "@/features/matching/components/inbox/inbox-model";
import type { GroupDto, InboxRowDto } from "@/features/matching/server/inbox";

function row(id: string, groupKey: string, amountMinor: number | null = 100): InboxRowDto {
  return {
    id,
    version: 1,
    kind: groupKey === "dup" ? "duplicate_line" : "missing_payment",
    groupKey,
    clientName: `Client ${id}`,
    policyNumber: `P-${id}`,
    productLine: "household",
    insurerId: "00000000-0000-4000-8000-000000000001",
    insurerCode: "LIP",
    advisorInitials: "LM",
    amountMinor,
    createdAt: "2026-12-01T00:00:00.000Z",
    assigneeName: null,
    canDecide: true,
  };
}

function group(groupKey: string, ids: string[], count = ids.length, nextAfter: string | null = null): GroupDto {
  return {
    groupKey,
    kind: groupKey === "dup" ? "duplicate_line" : "missing_payment",
    insurerCode: null,
    insurerName: null,
    count,
    moneyMinor: null,
    rule: null,
    rows: ids.map((id) => row(id, groupKey)),
    nextAfter,
  };
}

const groups = listGroups([group("miss", ["a", "b", "c"]), group("dup", ["d", "e"])], {}, new Set());
const rows = flatten(groups, new Set());

describe("inbox list model", () => {
  it("flattens groups in screen order and skips collapsed groups", () => {
    expect(rows.map((entry) => entry.row.id)).toEqual(["a", "b", "c", "d", "e"]);
    expect(flatten(groups, new Set(["miss"])).map((entry) => entry.row.id)).toEqual(["d", "e"]);
  });

  it("hides rows optimistically, lowers the counts and drops emptied groups", () => {
    const hidden = listGroups([group("miss", ["a", "b"], 12, "b"), group("dup", ["d"])], {}, new Set(["a", "d"]));
    expect(hidden.map((entry) => [entry.group.groupKey, entry.group.count, entry.remaining])).toEqual([["miss", 11, 10]]);
  });

  it("appends loaded pages and takes the cursor of the last one", () => {
    const loaded = listGroups([group("miss", ["a"], 3, "a")], { miss: [{ rows: [row("b", "miss"), row("c", "miss")], nextAfter: null }] }, new Set());
    expect(loaded[0]?.rows.map((item) => item.id)).toEqual(["a", "b", "c"]);
    expect(loaded[0]?.remaining).toBe(0);
    expect(loaded[0]?.nextAfter).toBeNull();
  });

  it("moves the active row with j/k, clamped, and between groups with [ and ]", () => {
    expect(moveActive(rows, null, 1)).toBe("a");
    expect(moveActive(rows, "a", 1)).toBe("b");
    expect(moveActive(rows, "a", -1)).toBe("a");
    expect(moveActive(rows, "e", 1)).toBe("e");
    expect(moveActive([], "a", 1)).toBeNull();
    expect(moveGroup(rows, "b", 1)).toBe("d");
    expect(moveGroup(rows, "e", -1)).toBe("a");
    expect(moveGroup(rows, "e", 1)).toBe("d");
  });

  it("toggles, extends a range from the anchor and toggles a whole group", () => {
    expect([...toggle(new Set(["a"]), "a")]).toEqual([]);
    expect([...toggle(new Set(), "b")]).toEqual(["b"]);
    expect([...extend(rows, new Set(), "b", "d")].sort()).toEqual(["b", "c", "d"]);
    expect([...extend(rows, new Set(["a"]), "d", "b")].sort()).toEqual(["a", "b", "c", "d"]);
    expect([...extend(rows, new Set(), null, "c")]).toEqual(["c"]);
    expect([...toggleGroup(rows, new Set(["a"]), "miss")].sort()).toEqual(["a", "b", "c"]);
    expect([...toggleGroup(rows, new Set(["a", "b", "c", "d"]), "miss")]).toEqual(["d"]);
  });

  it("counts only visible selected rows and sums their amounts", () => {
    const selection = visibleSelection(rows, new Set(["a", "e", "gone"]));
    expect(selection.map((item) => item.id)).toEqual(["a", "e"]);
    expect(sumMinor([...selection, row("n", "miss", null)])).toBe(200);
  });

  it("moves the active row to the next remaining one after a removal", () => {
    expect(nextAfterRemoval(rows, "b", new Set(["b", "c"]))).toBe("d");
    expect(nextAfterRemoval(rows, "e", new Set(["e"]))).toBe("d");
    expect(nextAfterRemoval(rows, "a", new Set(["b"]))).toBe("a");
    expect(nextAfterRemoval(rows, "a", new Set(["a", "b", "c", "d", "e"]))).toBeNull();
  });
});
