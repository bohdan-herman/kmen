import type { LibraryFileDto, LibraryInsurerDto } from "../server/library";

/**
 * The state of one library cell (04-screens §3): insurer × month. A statement
 * for month M is due on the insurer's statement day of M + 1; three days
 * later it is overdue. Before the insurer was added nothing is expected.
 */
export type CellKind = "not_expected" | "missing" | "overdue" | "waiting" | "uploading" | "imported" | "received" | "failed";

export interface CellState {
  kind: CellKind;
  files: LibraryFileDto[];
}

/** Days after the statement day before a missing statement is overdue (US-10). */
export const OVERDUE_GRACE_DAYS = 3;

export function statementDeadline(month: string, statementDay: number): Date {
  const [year = 0, monthNumber = 1] = month.split("-").map(Number);
  // Day 0 of the month after next is the last day of the next month: clamp the statement day to it.
  const lastDay = new Date(Date.UTC(year, monthNumber + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, monthNumber, Math.min(statementDay, lastDay) + OVERDUE_GRACE_DAYS, 23, 59, 59));
}

function fileKind(file: LibraryFileDto): CellKind {
  if (file.status === "uploading") {
    return "uploading";
  }
  switch (file.latestImport?.status) {
    case undefined:
    case "created":
    case "receiving":
      return "waiting";
    case "failed":
      return "failed";
    case "received":
    case "matching":
      return "imported";
    case "ready":
      return "received";
    case "discarded":
      return "waiting";
  }
}

/** What needs attention first when one cell holds several files. */
const PRIORITY: readonly CellKind[] = ["failed", "uploading", "waiting", "imported", "received"];

export function cellState(insurer: LibraryInsurerDto, month: string, files: readonly LibraryFileDto[], now: Date): CellState {
  const own = files.filter((file) => file.insurerId === insurer.id && file.month === month);
  if (own.length > 0) {
    const kinds = new Set(own.map(fileKind));
    return { kind: PRIORITY.find((kind) => kinds.has(kind)) ?? "waiting", files: own };
  }
  if (month < insurer.sinceMonth) {
    return { kind: "not_expected", files: [] };
  }
  return { kind: now > statementDeadline(month, insurer.statementDay) ? "overdue" : "missing", files: [] };
}

export const CELL_GLYPH: Readonly<Record<CellKind, string>> = {
  not_expected: "·",
  missing: "—",
  overdue: "!",
  waiting: "○",
  uploading: "○",
  imported: "●",
  received: "●",
  failed: "!",
};
