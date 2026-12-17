import { describe, expect, it } from "vitest";

import { cellState, statementDeadline } from "@/features/statements/components/cell-state";
import type { LibraryFileDto, LibraryInsurerDto } from "@/features/statements/server/library";

/** The library cell's state (04-screens §3): expected, missing, overdue, or what happened to the file. */

const insurer: LibraryInsurerDto = { id: "ins", shortCode: "LIP", name: "Lipová pojišťovna", statementDay: 10, sinceMonth: "2026-08" };

function file(overrides: Partial<LibraryFileDto> = {}): LibraryFileDto {
  return {
    fileId: crypto.randomUUID(),
    insurerId: "ins",
    month: "2026-11",
    name: "vypis.xlsx",
    sizeBytes: 1_000,
    status: "stored",
    uploadedAt: "2026-12-10T08:00:00.000Z",
    uploadedBy: "Jana",
    isSample: false,
    latestImport: null,
    ...overrides,
  };
}

const imported = (status: NonNullable<LibraryFileDto["latestImport"]>["status"]) => ({ importId: "imp", status, rowCount: 10, skippedRowCount: 0, matchedCount: 0 });

describe("statementDeadline", () => {
  it("is the statement day of the next month plus three days, clamped to short months", () => {
    expect(statementDeadline("2026-11", 10).toISOString()).toBe("2026-12-13T23:59:59.000Z");
    expect(statementDeadline("2026-12", 10).toISOString()).toBe("2027-01-13T23:59:59.000Z");
    expect(statementDeadline("2027-01", 31).toISOString()).toBe("2027-03-03T23:59:59.000Z");
  });
});

describe("cellState", () => {
  const before = new Date("2026-12-13T12:00:00Z");
  const after = new Date("2026-12-14T00:00:01Z");

  it("expects nothing before the insurer was added, then missing until the deadline, then overdue", () => {
    expect(cellState(insurer, "2026-07", [], after).kind).toBe("not_expected");
    expect(cellState(insurer, "2026-11", [], before).kind).toBe("missing");
    expect(cellState(insurer, "2026-11", [], after).kind).toBe("overdue");
  });

  it("shows what happened to the month's file", () => {
    expect(cellState(insurer, "2026-11", [file({ status: "uploading" })], after).kind).toBe("uploading");
    expect(cellState(insurer, "2026-11", [file()], after).kind).toBe("waiting");
    expect(cellState(insurer, "2026-11", [file({ latestImport: imported("received") })], after).kind).toBe("imported");
    expect(cellState(insurer, "2026-11", [file({ latestImport: imported("ready") })], after).kind).toBe("received");
    expect(cellState(insurer, "2026-11", [file({ latestImport: imported("failed") })], after).kind).toBe("failed");
  });

  it("lets the state that needs attention win when a month has several files, and ignores other insurers and months", () => {
    const files = [file({ latestImport: imported("ready") }), file({ latestImport: imported("failed") }), file({ insurerId: "other" }), file({ month: "2026-10" })];
    const state = cellState(insurer, "2026-11", files, after);
    expect(state.kind).toBe("failed");
    expect(state.files).toHaveLength(2);
  });
});
