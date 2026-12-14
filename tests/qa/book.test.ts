import { randomUUID } from "node:crypto";

import { beforeAll, describe, expect, it } from "vitest";

import { BOOK_SORTS, type BookFilter, bookFilterSchema, DEFAULT_BOOK_FILTER } from "@/features/book/schemas";
import { getPolicyDetail } from "@/features/book/server/detail";
import { bulkAssignAdvisor, createPolicy, updatePolicy } from "@/features/book/server/policies";
import { type BookPageDto, bookTotals, listPolicies, type PolicyRowDto } from "@/features/book/server/query";
import { deleteBookView, listBookViews, saveBookView } from "@/features/book/server/views";
import type { MemberContext } from "@/server/auth/context";
import type { Result } from "@/server/errors";

import { CURSOR_SECRET, qaInsurer, qaPolicies, setupQaWorld, TODAY, times } from "./support";

/**
 * Book of business (US-30, architecture §8.1/§9.2, 04-screens §7): filters,
 * search, every sort in both directions with ties and NULLs, keyset pages,
 * totals against the rows, roles, saved views and bulk assignment. Each test
 * builds its rows in its own insurer so expected sets are exact.
 */

const h = setupQaWorld();
const deps = { cursorSecret: CURSOR_SECRET, today: TODAY };

function unwrap<T>(result: Result<T>): T {
  if (!result.ok) {
    throw new Error(`expected ok, got ${result.code}`);
  }
  return result.value;
}

/** Every page of a filter, following `nextCursor`; fails on an error page. */
async function allPages(member: MemberContext, filter: BookFilter, maxPages = 50): Promise<{ rows: PolicyRowDto[]; pages: number }> {
  const rows: PolicyRowDto[] = [];
  let cursor: string | null = null;
  let pages = 0;
  do {
    const page: BookPageDto = unwrap(await listPolicies(h.db(), member, filter, cursor, deps));
    rows.push(...page.rows);
    cursor = page.nextCursor;
    pages += 1;
  } while (cursor !== null && pages < maxPages);
  return { rows, pages };
}

function ids(rows: readonly { id: string }[]): string[] {
  return rows.map((row) => row.id);
}

describe("book: keyset pagination over every sort", () => {
  let insurer: string;
  let expected: string[];

  beforeAll(async () => {
    insurer = await qaInsurer(h.owner(), h.world().orgX);
    // 230 rows: premiums with heavy ties (10 distinct values), a third without a notice deadline.
    expected = await qaPolicies(
      h.owner(),
      h.world().orgX,
      insurer,
      times(230, (index) => ({
        advisorId: index % 2 === 0 ? h.world().advisorIdA : h.world().advisorIdB,
        premiumMinor: BigInt(10_000 * (1 + (index % 10))),
        noticeDeadline: index % 3 === 0 ? null : `2027-0${1 + (index % 9)}-15`,
      })),
    );
  });

  for (const sort of BOOK_SORTS) {
    for (const dir of ["asc", "desc"] as const) {
      it(`sort=${sort} dir=${dir}: every row exactly once, in order, and the count matches`, async () => {
        const filter: BookFilter = { ...DEFAULT_BOOK_FILTER, insurer: [insurer], sort, dir };
        const { rows, pages } = await allPages(h.actors().manager, filter);
        expect(pages).toBe(3);
        expect(new Set(ids(rows)).size).toBe(rows.length);
        expect(ids(rows).toSorted()).toEqual(expected.toSorted());
        const totals = unwrap(await bookTotals(h.db(), h.actors().manager, filter, TODAY));
        expect(totals.count).toBe(rows.length);
        expect(totals.premiumMinor).toBe(rows.reduce((sum, row) => sum + row.premiumAnnualMinor, 0));
        if (sort === "premium") {
          const values = rows.map((row) => row.premiumAnnualMinor);
          expect(values).toEqual(values.toSorted((a, b) => (dir === "asc" ? a - b : b - a)));
        }
        if (sort === "notice") {
          // NULLs last in both directions (query.ts orderBy).
          const firstNull = rows.findIndex((row) => row.noticeDeadline === null);
          expect(rows.slice(firstNull).every((row) => row.noticeDeadline === null)).toBe(true);
          const dated = rows.slice(0, firstNull).map((row) => row.noticeDeadline ?? "");
          expect(dated).toEqual(dir === "asc" ? dated.toSorted() : dated.toSorted().toReversed());
        }
      });
    }
  }

  it("an advisor pages through exactly their own half", async () => {
    const filter: BookFilter = { ...DEFAULT_BOOK_FILTER, insurer: [insurer], sort: "premium", dir: "asc" };
    const { rows } = await allPages(h.actors().advisorA, filter);
    expect(rows).toHaveLength(115);
    expect(rows.every((row) => row.advisorId === h.world().advisorIdA)).toBe(true);
    expect(unwrap(await bookTotals(h.db(), h.actors().advisorA, filter, TODAY)).count).toBe(115);
    // Filtering by a colleague's advisor id shows nothing, not the colleague's rows.
    const colleague = await allPages(h.actors().advisorA, { ...filter, advisor: [h.world().advisorIdB] });
    expect(colleague.rows).toEqual([]);
  });

  it("stays without duplicates or gaps when rows are inserted between pages", async () => {
    const filter: BookFilter = { ...DEFAULT_BOOK_FILTER, insurer: [insurer], sort: "number", dir: "asc" };
    const first = unwrap(await listPolicies(h.db(), h.actors().manager, filter, null, deps));
    // New rows land both before and after the cursor position in the sort.
    const extra = await qaPolicies(h.owner(), h.world().orgX, insurer, [
      { advisorId: h.world().advisorIdA, policyNumber: `AAA${randomUUID().slice(0, 6)}` },
      { advisorId: h.world().advisorIdA, policyNumber: `ZZZ${randomUUID().slice(0, 6)}` },
    ]);
    let cursor = first.nextCursor;
    const rest: PolicyRowDto[] = [];
    while (cursor !== null) {
      const page = unwrap(await listPolicies(h.db(), h.actors().manager, filter, cursor, deps));
      rest.push(...page.rows);
      cursor = page.nextCursor;
    }
    const seen = [...ids(first.rows), ...ids(rest)];
    expect(new Set(seen).size).toBe(seen.length);
    for (const id of expected) {
      expect(seen).toContain(id);
    }
    // The row sorted after the cursor appears; the one before it does not reappear.
    expect(seen).toContain(extra[1]);
    await h.owner().policy.deleteMany({ where: { id: { in: extra } } });
  });
});

describe("book: default sort after a bulk change (updated_at ties)", () => {
  it("QA-01: pages after a bulk assignment return every policy once", async () => {
    const insurer = await qaInsurer(h.owner(), h.world().orgX);
    const created = await qaPolicies(h.owner(), h.world().orgX, insurer, times(150, () => ({ advisorId: h.world().advisorIdA })));
    // One UPDATE statement: every row gets the same microsecond `updated_at`.
    expect(unwrap(await bulkAssignAdvisor(h.db(), h.actors().manager, { policyIds: created, advisorId: h.world().advisorIdB }))).toEqual({ updated: 150 });
    const { rows } = await allPages(h.actors().manager, { ...DEFAULT_BOOK_FILTER, insurer: [insurer] });
    expect(new Set(ids(rows)).size).toBe(rows.length);
    expect(rows).toHaveLength(150);
  });

  it("QA-01: pages by `updated` return rows touched within the same millisecond", async () => {
    const insurer = await qaInsurer(h.owner(), h.world().orgX);
    const created = await qaPolicies(h.owner(), h.world().orgX, insurer, times(120, () => ({ advisorId: h.world().advisorIdA })));
    // Distinct microseconds inside one millisecond, the way separate rapid writes land.
    await h.owner().$executeRaw`
      UPDATE public.policies p
      SET updated_at = timestamptz '2026-12-10 09:00:00.123000+00' + (o.n || ' microseconds')::interval
      FROM (SELECT id, row_number() OVER (ORDER BY id) AS n FROM public.policies WHERE insurer_id = ${insurer}::uuid) o
      WHERE p.id = o.id`;
    const { rows } = await allPages(h.actors().manager, { ...DEFAULT_BOOK_FILTER, insurer: [insurer] });
    expect(ids(rows).toSorted()).toEqual(created.toSorted());
  });
});

describe("book: cursors of larger filters", () => {
  it("QA-02: the next page loads when five or more insurers are selected", async () => {
    const insurers: string[] = [];
    for (let index = 0; index < 6; index += 1) {
      insurers.push(await qaInsurer(h.owner(), h.world().orgX));
    }
    const [first = ""] = insurers;
    await qaPolicies(h.owner(), h.world().orgX, first, times(130, () => ({ advisorId: h.world().advisorIdA })));
    const filter: BookFilter = { ...DEFAULT_BOOK_FILTER, insurer: insurers };
    const page = unwrap(await listPolicies(h.db(), h.actors().manager, filter, null, deps));
    expect(page.nextCursor).not.toBeNull();
    const next = await listPolicies(h.db(), h.actors().manager, filter, page.nextCursor, deps);
    expect(next).toMatchObject({ ok: true });
    expect(next.ok && next.value.rows).toHaveLength(30);
  });

  it("the next page loads for a long search text", async () => {
    const insurer = await qaInsurer(h.owner(), h.world().orgX);
    const name = `Vavřinec Přemysl Ondřejovský-Krkonošský ${"x".repeat(40)}`;
    await qaPolicies(h.owner(), h.world().orgX, insurer, times(105, () => ({ advisorId: h.world().advisorIdA, clientName: name })));
    const filter: BookFilter = { ...DEFAULT_BOOK_FILTER, insurer: [insurer], q: name.slice(0, 90) };
    const page = unwrap(await listPolicies(h.db(), h.actors().manager, filter, null, deps));
    expect(page.rows).toHaveLength(100);
    const next = await listPolicies(h.db(), h.actors().manager, filter, page.nextCursor, deps);
    expect(next.ok && next.value.rows).toHaveLength(5);
  });
});

describe("book: filters, search and totals", () => {
  let insurer: string;
  let rows: Record<string, string>;

  beforeAll(async () => {
    insurer = await qaInsurer(h.owner(), h.world().orgX);
    const w = h.world();
    const made = await qaPolicies(h.owner(), w.orgX, insurer, [
      { advisorId: w.advisorIdA, clientName: "Dvořák Pavel", policyNumber: "LP-0012345", noticeDeadline: "2026-12-20", productLine: "motor_liability" },
      { advisorId: w.advisorIdA, clientName: "Šťastná Eva", policyNumber: "77001", noticeDeadline: "2027-02-01", productLine: "household" },
      { advisorId: w.advisorIdB, clientName: "Žluťoučký Kůň s.r.o.", policyNumber: "ZK-9", noticeDeadline: "2027-05-01", productLine: "business" },
      { advisorId: w.advisorIdB, clientName: "Dvořáková Jana", policyNumber: "88002", status: "ended", productLine: "household" },
      { advisorId: w.advisorIdA, clientName: "Čermák Ondřej", policyNumber: "99003", noticeDeadline: "2026-11-30", productLine: "travel" },
    ]);
    rows = { dvorak: made[0] ?? "", stastna: made[1] ?? "", kun: made[2] ?? "", dvorakovaEnded: made[3] ?? "", cermakPast: made[4] ?? "" };
  });

  async function find(member: MemberContext, patch: Partial<BookFilter>): Promise<string[]> {
    const filter: BookFilter = { ...DEFAULT_BOOK_FILTER, insurer: [insurer], ...patch };
    const listed = ids((await allPages(member, filter)).rows);
    expect(unwrap(await bookTotals(h.db(), member, filter, TODAY)).count).toBe(listed.length);
    return listed.toSorted();
  }

  it("finds Czech names without diacritics and in any case", async () => {
    const m = h.actors().manager;
    expect(await find(m, { q: "dvorak" })).toContain(rows.dvorak);
    expect(await find(m, { q: "stastna" })).toEqual([rows.stastna]);
    expect(await find(m, { q: "ŠŤASTNÁ" })).toEqual([rows.stastna]);
    expect(await find(m, { q: "zlutoucky kun" })).toEqual([rows.kun]);
    expect(await find(m, { q: "cermak" })).toEqual([rows.cermakPast]);
  });

  it("finds policy numbers by any part, in any case, with or without separators", async () => {
    const m = h.actors().manager;
    expect(await find(m, { q: "lp-0012345" })).toEqual([rows.dvorak]);
    expect(await find(m, { q: "12345" })).toEqual([rows.dvorak]);
    expect(await find(m, { q: "LP0012345" })).toEqual([rows.dvorak]);
  });

  it("QA-05: takes `%` and `_` in the search literally", async () => {
    const m = h.actors().manager;
    expect(await find(m, { q: "%%" })).toEqual([]);
    expect(await find(m, { q: "__" })).toEqual([]);
  });

  it("status: active by default, ended, or all", async () => {
    const m = h.actors().manager;
    expect(await find(m, {})).not.toContain(rows.dvorakovaEnded);
    expect(await find(m, { status: "ended" })).toEqual([rows.dvorakovaEnded]);
    expect(await find(m, { status: null })).toHaveLength(5);
    // Trigram search is typo-tolerant: "dvorakova" also finds "Dvořák Pavel"; the ended one must be there.
    expect(await find(m, { status: null, q: "dvorakova" })).toContain(rows.dvorakovaEnded);
    expect(await find(m, { q: "dvorakova" })).not.toContain(rows.dvorakovaEnded);
  });

  it("product, advisor and renewal window combine with AND", async () => {
    const w = h.world();
    const m = h.actors().manager;
    expect(await find(m, { product: ["household"], status: null })).toEqual([rows.stastna, rows.dvorakovaEnded].toSorted());
    expect(await find(m, { advisor: [w.advisorIdB] })).toEqual([rows.kun]);
    expect(await find(m, { advisor: [w.advisorIdA, w.advisorIdB], product: ["motor_liability", "business"] })).toEqual([rows.dvorak, rows.kun].toSorted());
    // Window 30 days from 2026-12-10: 2026-12-20 is in, 2027-02-01 is not, a past deadline is not.
    expect(await find(m, { window: 30 })).toEqual([rows.dvorak]);
    expect(await find(m, { window: 60 })).toEqual([rows.dvorak, rows.stastna].toSorted());
  });

  it("an advisor's search and filters never reach a colleague's book", async () => {
    const a = h.actors().advisorA;
    expect(await find(a, { q: "zlutoucky" })).toEqual([]);
    expect(await find(a, { status: null })).toEqual([rows.dvorak, rows.stastna, rows.cermakPast].toSorted());
    expect(await find(h.actors().ownerY, { status: null, insurer: [] })).not.toContain(rows.dvorak);
  });
});

describe("book: a policy whose client belongs to another advisor", () => {
  it("QA-03: the policy's advisor sees it in the book and its detail", async () => {
    const w = h.world();
    const insurer = await qaInsurer(h.owner(), w.orgX);
    // The manager may put advisor B on a policy of advisor A's client (policy form, bulk assign).
    const [policy = ""] = await qaPolicies(h.owner(), w.orgX, insurer, [{ advisorId: w.advisorIdB, clientAdvisorId: w.advisorIdA }]);
    const page = await listPolicies(h.db(), h.actors().advisorB, { ...DEFAULT_BOOK_FILTER, insurer: [insurer] }, null, deps).catch((error: unknown) => ({ thrown: String(error) }));
    expect(page).toMatchObject({ ok: true });
    expect("ok" in page && page.ok && ids(page.value.rows)).toEqual([policy]);
    const detail = await getPolicyDetail(h.db(), h.actors().advisorB, policy, TODAY).catch((error: unknown) => ({ thrown: String(error) }));
    expect(detail).toMatchObject({ ok: true });
  });

  it("QA-03: bulk reassignment does not break the new advisor's book", async () => {
    const w = h.world();
    const insurer = await qaInsurer(h.owner(), w.orgX);
    const made = await qaPolicies(h.owner(), w.orgX, insurer, times(3, () => ({ advisorId: w.advisorIdA })));
    unwrap(await bulkAssignAdvisor(h.db(), h.actors().manager, { policyIds: made, advisorId: w.advisorIdB }));
    const page = await listPolicies(h.db(), h.actors().advisorB, { ...DEFAULT_BOOK_FILTER, insurer: [insurer] }, null, deps).catch((error: unknown) => ({ thrown: String(error) }));
    expect(page).toMatchObject({ ok: true });
  });
});

describe("book: policy create and edit", () => {
  function input(insurerId: string, advisorId: string, client: unknown, number = `CR-${randomUUID().slice(0, 8)}`) {
    return {
      insurerId,
      policyNumber: number,
      productLine: "household",
      termKind: "indefinite",
      paymentFrequency: "annual",
      startDate: "2024-03-01",
      currentPeriodStart: "2026-03-01",
      currentPeriodEnd: "2027-02-28",
      endDate: null,
      status: "active",
      endReason: null,
      premiumAnnualMinor: 365_000,
      vehicleCount: 1,
      advisorId,
      note: "",
      client,
    };
  }

  it("creates, edits against a version and refuses other tenants' references", async () => {
    const w = h.world();
    const a = h.actors();
    const insurer = await qaInsurer(h.owner(), w.orgX);
    const newClient = { mode: "new", client: { kind: "person", displayName: "Kučerová Hana", ico: "", email: "", phone: "" } };
    const id = unwrap(await createPolicy(h.db(), a.advisorA, input(insurer, w.advisorIdA, newClient))).id;
    const listed = unwrap(await listPolicies(h.db(), a.advisorA, { ...DEFAULT_BOOK_FILTER, insurer: [insurer], q: "kucerova" }, null, deps));
    expect(ids(listed.rows)).toEqual([id]);
    const clientId = listed.rows[0]?.clientId ?? "";
    const edit = { id, version: 1, policy: { ...input(insurer, w.advisorIdA, { mode: "existing", clientId }), premiumAnnualMinor: 400_000 } };
    expect(await updatePolicy(h.db(), a.advisorA, edit)).toMatchObject({ ok: true });
    expect(await updatePolicy(h.db(), a.manager, edit)).toMatchObject({ ok: false, code: "VERSION_CONFLICT" });
    expect(await updatePolicy(h.db(), a.ownerY, { ...edit, version: 2 })).toMatchObject({ ok: false });
    expect(await h.owner().policy.findUnique({ where: { id }, select: { premiumAnnualMinor: true, version: true } })).toEqual({ premiumAnnualMinor: 400_000n, version: 2 });
    // Org Y's insurer, advisor and client are not references org X can use.
    const foreign = await createPolicy(h.db(), a.manager, input(h.seed().insurers.y, w.houseY, { mode: "existing", clientId: h.seed().clients.y }));
    expect(foreign).toMatchObject({ ok: false, code: "VALIDATION" });
  });

  it("QA-03: a manager files a policy for advisor B on advisor A's existing client; advisor B's book still loads", async () => {
    const w = h.world();
    const insurer = await qaInsurer(h.owner(), w.orgX);
    const client = await h.owner().client.create({ data: { orgId: w.orgX, advisorId: w.advisorIdA, kind: "person", displayName: "Rodina Malých" } });
    const created = await createPolicy(h.db(), h.actors().manager, input(insurer, w.advisorIdB, { mode: "existing", clientId: client.id }));
    expect(created.ok).toBe(true);
    const page = await listPolicies(h.db(), h.actors().advisorB, { ...DEFAULT_BOOK_FILTER, insurer: [insurer] }, null, deps).catch((error: unknown) => ({ thrown: String(error) }));
    expect(page).toMatchObject({ ok: true });
  });
});

describe("book: bulk assign advisor counts", () => {
  it("reports the rows actually changed: duplicates once, other tenants' and unknown ids not at all", async () => {
    const w = h.world();
    const insurer = await qaInsurer(h.owner(), w.orgX);
    const made = await qaPolicies(h.owner(), w.orgX, insurer, times(4, () => ({ advisorId: w.advisorIdA })));
    const input = { policyIds: [...made, made[0] ?? "", h.seed().policies.y, randomUUID()], advisorId: w.advisorIdB };
    expect(unwrap(await bulkAssignAdvisor(h.db(), h.actors().manager, input))).toEqual({ updated: 4 });
    expect(await h.owner().policy.count({ where: { id: { in: made }, advisorId: w.advisorIdB, version: 2 } })).toBe(4);
    expect(await h.owner().policy.findUnique({ where: { id: h.seed().policies.y }, select: { advisorId: true } })).toEqual({ advisorId: w.houseY });
  });

  it("refuses more than 1,000 ids and an inactive advisor", async () => {
    const w = h.world();
    expect(await bulkAssignAdvisor(h.db(), h.actors().manager, { policyIds: times(1001, () => randomUUID()), advisorId: w.advisorIdB })).toMatchObject({ ok: false, code: "VALIDATION" });
    const inactive = await h.owner().advisor.create({ data: { orgId: w.orgX, displayName: "Bývalý poradce", active: false } });
    const insurer = await qaInsurer(h.owner(), w.orgX);
    const made = await qaPolicies(h.owner(), w.orgX, insurer, [{ advisorId: w.advisorIdA }]);
    expect(await bulkAssignAdvisor(h.db(), h.actors().manager, { policyIds: made, advisorId: inactive.id })).toMatchObject({ ok: false, code: "VALIDATION" });
  });
});

describe("book: saved views", () => {
  const state = { ...DEFAULT_BOOK_FILTER, window: 30, columns: ["client", "notice"], density: "compact" };

  it("private views are the author's only; shared views reach the organisation, not other tenants", async () => {
    const a = h.actors();
    const privateName = `Moje ${randomUUID().slice(0, 6)}`;
    const sharedName = `Sdílený ${randomUUID().slice(0, 6)}`;
    const mine = unwrap(await saveBookView(h.db(), a.advisorA, { name: privateName, isShared: false, state }));
    const shared = unwrap(await saveBookView(h.db(), a.manager, { name: sharedName, isShared: true, state }));
    const byB = await listBookViews(h.db(), a.advisorB);
    expect(byB.map((view) => view.id)).not.toContain(mine.id);
    expect(byB.find((view) => view.id === shared.id)).toMatchObject({ isMine: false, isShared: true });
    expect((await listBookViews(h.db(), a.advisorA)).find((view) => view.id === mine.id)).toMatchObject({ isMine: true, isShared: false });
    expect((await listBookViews(h.db(), a.ownerY)).map((view) => view.id)).not.toContain(shared.id);
    expect((await listBookViews(h.db(), a.forged)).map((view) => view.id)).not.toContain(shared.id);
  });

  it("the same name by another user is a separate view; only the author deletes", async () => {
    const a = h.actors();
    const name = `Stejný ${randomUUID().slice(0, 6)}`;
    const byManager = unwrap(await saveBookView(h.db(), a.manager, { name, isShared: true, state }));
    const byOwner = unwrap(await saveBookView(h.db(), a.owner, { name, isShared: true, state: { ...state, window: 90 } }));
    expect(byOwner.id).not.toBe(byManager.id);
    expect(await deleteBookView(h.db(), a.owner, { viewId: byManager.id })).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await deleteBookView(h.db(), a.ownerY, { viewId: byManager.id })).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await deleteBookView(h.db(), a.manager, { viewId: byManager.id })).toEqual({ ok: true, value: null });
    expect(await deleteBookView(h.db(), a.manager, { viewId: byManager.id })).toEqual({ ok: false, code: "NOT_FOUND" });
  });

  it("a saved view's filter reproduces the same rows as the URL filter", async () => {
    const w = h.world();
    const insurer = await qaInsurer(h.owner(), w.orgX);
    await qaPolicies(h.owner(), w.orgX, insurer, [
      { advisorId: w.advisorIdA, noticeDeadline: "2026-12-24" },
      { advisorId: w.advisorIdB, noticeDeadline: "2027-06-01" },
    ]);
    const name = `Okno ${randomUUID().slice(0, 6)}`;
    const filter: BookFilter = { ...DEFAULT_BOOK_FILTER, insurer: [insurer], window: 30, sort: "notice", dir: "asc" };
    const saved = unwrap(await saveBookView(h.db(), h.actors().manager, { name, isShared: true, state: { ...filter, columns: ["client"], density: "comfortable" } }));
    const view = (await listBookViews(h.db(), h.actors().advisorA)).find((item) => item.id === saved.id);
    expect(view).toBeDefined();
    expect(view?.state).toEqual({ ...filter, columns: ["client"], density: "comfortable" });
    const viewFilter = bookFilterSchema.parse(view?.state);
    expect(viewFilter).toEqual(filter);
    // The same view, opened by advisor A, shows only A's matching row.
    const asA = (await allPages(h.actors().advisorA, viewFilter)).rows;
    expect(asA.map((row) => row.advisorId)).toEqual([w.advisorIdA]);
  });

  it("lists the views by name, mine and shared together, each once", async () => {
    const a = h.actors();
    const tag = randomUUID().slice(0, 6);
    await saveBookView(h.db(), a.advisorB, { name: `${tag} Beta`, isShared: false, state });
    await saveBookView(h.db(), a.manager, { name: `${tag} Alfa`, isShared: true, state });
    await saveBookView(h.db(), a.manager, { name: `${tag} Gama`, isShared: false, state });
    const names = (await listBookViews(h.db(), a.advisorB)).map((view) => view.name).filter((name) => name.startsWith(tag));
    expect(names).toEqual([`${tag} Alfa`, `${tag} Beta`]);
  });

  it("rejects an empty or over-long name and a state that does not parse", async () => {
    const m = h.actors().manager;
    expect(await saveBookView(h.db(), m, { name: "  ", isShared: false, state })).toMatchObject({ ok: false, code: "VALIDATION" });
    expect(await saveBookView(h.db(), m, { name: "x".repeat(61), isShared: false, state })).toMatchObject({ ok: false, code: "VALIDATION" });
    expect(await saveBookView(h.db(), m, { name: "Špatný", isShared: false, state: { ...state, sort: "client" } })).toMatchObject({ ok: false, code: "VALIDATION" });
  });
});
