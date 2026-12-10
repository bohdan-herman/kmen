import { randomUUID } from "node:crypto";

import { beforeAll, describe, expect, it } from "vitest";

import { BOOK_PAGE_SIZE, BOOK_SORTS, type BookFilter, DEFAULT_BOOK_FILTER } from "@/features/book/schemas";
import { bookTotals, listPolicies } from "@/features/book/server/query";
import { policyKey } from "@/shared/policy-key";

import { memberCtx } from "../support/contexts";
import { setupIsolationWorld } from "../support/isolation";
import { createInsurer } from "../support/matching-book";

/**
 * Keyset paging of the book (03 §9.2) for every sort in both directions:
 * the first page and the page after its signed cursor together are the
 * whole filtered book, in order, without a row twice — including the
 * nullable notice-deadline column, whose nulls sort last. Filters narrow
 * the same query the footer totals count.
 */

const h = setupIsolationWorld();
const SECRET = "book-paging-cursor-secret-0123456789abcdef";
const TODAY = "2026-12-09";
const COUNT = BOOK_PAGE_SIZE + 7;

let insurerId: string;
const ids: string[] = [];

const manager = () => memberCtx(h.world().managerX, h.world().orgX, "manager");
const advisorA = () => memberCtx(h.world().advisorX, h.world().orgX, "advisor", { advisorId: h.world().advisorIdA });

function day(offset: number): Date {
  return new Date(Date.parse(`${TODAY}T00:00:00Z`) + offset * 86_400_000);
}

beforeAll(async () => {
  const { orgX, advisorIdA, advisorIdB } = h.world();
  insurerId = (await createInsurer(h.owner(), orgX, "PGN")).insurerId;
  const client = await h.owner().client.create({ data: { orgId: orgX, advisorId: advisorIdA, kind: "person", displayName: "Stránková Paula" } });
  const other = await h.owner().client.create({ data: { orgId: orgX, advisorId: advisorIdB, kind: "company", displayName: "Listovací s.r.o." } });
  const rows = Array.from({ length: COUNT }, (_, index) => {
    const number = `PG-${String(index).padStart(4, "0")}`;
    const ended = index % 13 === 0;
    return {
      id: randomUUID(),
      orgId: orgX,
      clientId: index % 2 === 0 ? client.id : other.id,
      insurerId,
      advisorId: index % 2 === 0 ? advisorIdA : advisorIdB,
      productLine: index % 3 === 0 ? ("motor_liability" as const) : ("household" as const),
      policyNumber: number,
      policyKey: policyKey(number, []),
      status: ended ? ("ended" as const) : ("active" as const),
      termKind: "indefinite" as const,
      startDate: day(-400 - index),
      endDate: ended ? day(-10) : null,
      endReason: ended ? ("notice_client" as const) : null,
      currentPeriodStart: day(-200),
      currentPeriodEnd: day(165),
      paymentFrequency: "annual" as const,
      // Equal premiums in pairs, so ties are broken by id.
      premiumAnnualMinor: BigInt(100_000 + Math.floor(index / 2) * 1_000),
      vehicleCount: 1,
    };
  });
  await h.owner().policy.createMany({ data: rows });
  ids.push(...rows.map((row) => row.id));
  // Half of the book without a notice deadline: the notice sort's nulls come last, and a page can end on one.
  for (const [index, id] of ids.entries()) {
    await h.owner().policy.update({ where: { id }, data: { noticeDeadline: index < 60 ? day(index % 90) : null, sendByDate: index < 60 ? day((index % 90) - 7) : null } });
  }
}, 120_000);

async function allPages(filter: BookFilter): Promise<string[]> {
  const first = await listPolicies(h.db(), manager(), filter, null, { cursorSecret: SECRET, today: TODAY });
  if (!first.ok) throw new Error(first.code);
  const seen = first.value.rows.map((row) => row.id);
  let cursor = first.value.nextCursor;
  while (cursor !== null) {
    const next = await listPolicies(h.db(), manager(), filter, cursor, { cursorSecret: SECRET, today: TODAY });
    if (!next.ok) throw new Error(next.code);
    seen.push(...next.value.rows.map((row) => row.id));
    cursor = next.value.nextCursor;
  }
  return seen;
}

describe("book keyset paging", () => {
  for (const sort of BOOK_SORTS) {
    for (const dir of ["asc", "desc"] as const) {
      it(`pages by ${sort} ${dir} through every row once`, async () => {
        const filter: BookFilter = { ...DEFAULT_BOOK_FILTER, status: null, insurer: [insurerId], sort, dir };
        const seen = await allPages(filter);
        expect(seen).toHaveLength(COUNT);
        expect(new Set(seen)).toEqual(new Set(ids));
      }, 60_000);
    }
  }

  it("pages by updated through rows one statement changed in the same instant", async () => {
    // An import touches hundreds of policies at once: every row shares updated_at, so only the id
    // breaks ties, and the cursor must carry the timestamp exactly (it is stored in milliseconds).
    await h.owner().policy.updateMany({ where: { id: { in: ids } }, data: { vehicleCount: 1 } });
    for (const dir of ["asc", "desc"] as const) {
      const seen = await allPages({ ...DEFAULT_BOOK_FILTER, status: null, insurer: [insurerId], sort: "updated", dir });
      expect(seen).toHaveLength(COUNT);
      expect(new Set(seen)).toEqual(new Set(ids));
    }
  }, 60_000);

  it("puts policies without a notice deadline last in both directions", async () => {
    for (const dir of ["asc", "desc"] as const) {
      const seen = await allPages({ ...DEFAULT_BOOK_FILTER, status: null, insurer: [insurerId], sort: "notice", dir });
      const withNotice = new Set(ids.slice(0, 60));
      expect(seen.slice(0, 60).every((id) => withNotice.has(id))).toBe(true);
      expect(seen.slice(60).some((id) => withNotice.has(id))).toBe(false);
    }
  }, 60_000);

  it("refuses a cursor replayed under another sort, a tampered one and a malformed filter", async () => {
    const filter: BookFilter = { ...DEFAULT_BOOK_FILTER, status: null, insurer: [insurerId], sort: "number", dir: "asc" };
    const first = await listPolicies(h.db(), manager(), filter, null, { cursorSecret: SECRET, today: TODAY });
    const cursor = first.ok ? first.value.nextCursor : null;
    expect(cursor).not.toBeNull();
    expect(await listPolicies(h.db(), manager(), { ...filter, sort: "premium" }, cursor, { cursorSecret: SECRET, today: TODAY })).toEqual({ ok: false, code: "VALIDATION" });
    expect(await listPolicies(h.db(), manager(), filter, `${cursor ?? ""}x`, { cursorSecret: SECRET, today: TODAY })).toEqual({ ok: false, code: "VALIDATION" });
    expect(await listPolicies(h.db(), manager(), { ...filter, sort: "colour" }, null, { cursorSecret: SECRET, today: TODAY })).toEqual({ ok: false, code: "VALIDATION" });
    expect(await bookTotals(h.db(), manager(), { window: 45 }, TODAY)).toEqual({ ok: false, code: "VALIDATION" });
  });
});

describe("book filters", () => {
  const base = (): BookFilter => ({ ...DEFAULT_BOOK_FILTER, status: null, insurer: [insurerId] });

  it("narrows by advisor, product, status and renewal window, and the totals count the same rows", async () => {
    const { advisorIdB } = h.world();
    const byAdvisor = await allPages({ ...base(), advisor: [advisorIdB] });
    expect(byAdvisor).toHaveLength(Math.floor(COUNT / 2));
    const motor = await allPages({ ...base(), product: ["motor_liability"] });
    expect(motor).toHaveLength(Math.ceil(COUNT / 3));
    const ended = await allPages({ ...base(), status: "ended" });
    expect(ended).toHaveLength(Math.ceil(COUNT / 13));

    const window = { ...base(), window: 30 as const };
    const due = await allPages(window);
    // Active policies with a notice deadline within 30 days of today (offsets 0…30 of the first 60).
    const expected = ids.slice(0, 60).filter((_, index) => index % 90 <= 30 && index % 13 !== 0);
    expect(new Set(due)).toEqual(new Set(expected));
    expect(await bookTotals(h.db(), manager(), window, TODAY)).toEqual({ ok: true, value: { count: expected.length, premiumMinor: expect.any(Number) } });

    const page = await listPolicies(h.db(), manager(), { ...base(), status: "ended" }, null, { cursorSecret: SECRET, today: TODAY });
    expect(page.ok && page.value.rows.every((row) => row.endDate !== null && row.status === "ended")).toBe(true);
  }, 60_000);

  it("searches by number, by its canonical key and by client name; punctuation alone matches nothing extra", async () => {
    expect(await allPages({ ...base(), q: "PG-0042" })).toEqual([ids[42]]);
    expect(await allPages({ ...base(), q: "pg 0042" })).toEqual([ids[42]]);
    const byName = await allPages({ ...base(), q: "Listovací" });
    expect(byName).toHaveLength(Math.floor(COUNT / 2));
    expect(await allPages({ ...base(), q: "--" })).toEqual([]);
  }, 60_000);

  it("shows an advisor only their own rows and totals", async () => {
    const own = await listPolicies(h.db(), advisorA(), { ...base() }, null, { cursorSecret: SECRET, today: TODAY });
    expect(own.ok && own.value.rows.length).toBe(Math.ceil(COUNT / 2));
    expect(await bookTotals(h.db(), advisorA(), base(), TODAY)).toMatchObject({ ok: true, value: { count: Math.ceil(COUNT / 2) } });
  });
});
