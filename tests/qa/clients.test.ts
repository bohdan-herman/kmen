import { randomUUID } from "node:crypto";

import { beforeAll, describe, expect, it } from "vitest";

import { DEFAULT_BOOK_FILTER } from "@/features/book/schemas";
import { listPolicies } from "@/features/book/server/query";
import { type ClientListDto, type ClientRowDto, createClient, getClientDetail, listClients, updateClient } from "@/features/clients/server/clients";
import type { MemberContext } from "@/server/auth/context";
import type { Result } from "@/server/errors";
import { lookupClients } from "@/server/search/clients";

import { CURSOR_SECRET, qaInsurer, qaPolicies, setupQaWorld, TODAY, times } from "./support";

/**
 * Clients (US-32, 04-screens §8): the keyset list by name, typo- and
 * diacritics-tolerant search with "nearest" suggestions, the per-row policy
 * figures, create and edit with version checks, roles and tenants.
 */

const h = setupQaWorld();

function unwrap<T>(result: Result<T>): T {
  if (!result.ok) {
    throw new Error(`expected ok, got ${result.code}`);
  }
  return result.value;
}

async function allPages(member: MemberContext): Promise<ClientRowDto[]> {
  const rows: ClientRowDto[] = [];
  let cursor: string | null = null;
  for (let pages = 0; pages < 50; pages += 1) {
    const page: ClientListDto = unwrap(await listClients(h.db(), member, "", cursor, CURSOR_SECRET));
    rows.push(...page.rows);
    cursor = page.nextCursor;
    if (cursor === null) {
      break;
    }
  }
  return rows;
}

async function person(member: MemberContext, advisorId: string, displayName: string): Promise<string> {
  return unwrap(await createClient(h.db(), member, { advisorId, client: { kind: "person", displayName, ico: "", email: "", phone: "" } })).id;
}

describe("clients: keyset list", () => {
  beforeAll(async () => {
    const w = h.world();
    // 240 clients: 60 share one name (ties broken by id), the rest alternate advisors.
    await h.owner().client.createMany({
      data: times(240, (index) => ({
        orgId: w.orgX,
        advisorId: index % 2 === 0 ? w.advisorIdA : w.advisorIdB,
        kind: "person" as const,
        displayName: index < 60 ? "Novák Jan" : `Klient ${String(index).padStart(4, "0")}`,
      })),
    });
  });

  it("returns every visible client exactly once, in name order, for managers", async () => {
    const w = h.world();
    const rows = await allPages(h.actors().manager);
    const expected = await h.owner().client.findMany({ where: { orgId: w.orgX }, select: { id: true } });
    expect(new Set(rows.map((row) => row.id)).size).toBe(rows.length);
    expect(rows.map((row) => row.id).toSorted()).toEqual(expected.map((row) => row.id).toSorted());
    const ties = rows.filter((row) => row.name === "Novák Jan").map((row) => row.id);
    expect(ties).toEqual(ties.toSorted());
  });

  it("an advisor pages through their own clients only", async () => {
    const w = h.world();
    const rows = await allPages(h.actors().advisorA);
    const expected = await h.owner().client.count({ where: { orgId: w.orgX, advisorId: w.advisorIdA } });
    expect(rows).toHaveLength(expected);
    expect(rows.every((row) => row.advisorId === w.advisorIdA)).toBe(true);
    expect((await allPages(h.actors().ownerY)).some((row) => row.advisorId === w.advisorIdA)).toBe(false);
  });

  it("inserts between pages neither duplicate nor lose rows", async () => {
    const first = unwrap(await listClients(h.db(), h.actors().manager, "", null, CURSOR_SECRET));
    const early = await person(h.actors().manager, h.world().advisorIdA, `Aaaa ${randomUUID().slice(0, 6)}`);
    const late = await person(h.actors().manager, h.world().advisorIdA, `Zzzz ${randomUUID().slice(0, 6)}`);
    const rest: ClientRowDto[] = [];
    let cursor = first.nextCursor;
    while (cursor !== null) {
      const page = unwrap(await listClients(h.db(), h.actors().manager, "", cursor, CURSOR_SECRET));
      rest.push(...page.rows);
      cursor = page.nextCursor;
    }
    const seen = [...first.rows, ...rest].map((row) => row.id);
    expect(new Set(seen).size).toBe(seen.length);
    expect(seen).toContain(late);
    expect(seen).not.toContain(early);
  });

  it("refuses a cursor together with a search, and a forged cursor", async () => {
    const first = unwrap(await listClients(h.db(), h.actors().manager, "", null, CURSOR_SECRET));
    expect(await listClients(h.db(), h.actors().manager, "novak", first.nextCursor, CURSOR_SECRET)).toMatchObject({ ok: false, code: "VALIDATION" });
    expect(await listClients(h.db(), h.actors().manager, "", "abc.def", CURSOR_SECRET)).toMatchObject({ ok: false, code: "VALIDATION" });
    expect(await listClients(h.db(), h.actors().ownerY, "", first.nextCursor, CURSOR_SECRET)).toMatchObject({ ok: false, code: "VALIDATION" });
  });
});

describe("clients: Czech names", () => {
  let names: Record<string, string>;

  beforeAll(async () => {
    const w = h.world();
    const m = h.actors().manager;
    names = {
      dvorak: await person(m, w.advisorIdA, "Dvořák Pavel"),
      stastna: await person(m, w.advisorIdA, "Šťastná Eva"),
      zdarsky: await person(m, w.advisorIdB, "Ždárský Oldřich"),
      chalupa: await person(m, w.advisorIdA, "Chalupa Karel"),
      cibulka: await person(m, w.advisorIdA, "Cibulka Petr"),
      capek: await person(m, w.advisorIdA, "Čapek Josef"),
      zeman: await person(m, w.advisorIdA, "Zeman Adam"),
    };
  });

  async function search(member: MemberContext, q: string): Promise<string[]> {
    return unwrap(await listClients(h.db(), member, q, null, CURSOR_SECRET)).rows.map((row) => row.id);
  }

  it("finds names without diacritics, in any case and with a typo", async () => {
    const m = h.actors().manager;
    expect(await search(m, "dvorak")).toContain(names.dvorak);
    expect(await search(m, "stastna")).toContain(names.stastna);
    expect(await search(m, "ŠŤASTNÁ")).toContain(names.stastna);
    expect(await search(m, "zdarsky")).toContain(names.zdarsky);
    expect(await search(m, "Dvorrak Pavel")).toContain(names.dvorak);
    expect(unwrap(await lookupClients(h.db(), m, { q: "stastna" })).map((row) => row.id)).toContain(names.stastna);
  });

  it("suggests the nearest names when nothing matches, never a colleague's", async () => {
    const none = unwrap(await listClients(h.db(), h.actors().manager, "Ždárek", null, CURSOR_SECRET));
    expect(none.rows).toEqual([]);
    expect(none.nearest).toContain("Ždárský Oldřich");
    const asA = unwrap(await listClients(h.db(), h.actors().advisorA, "Ždárek", null, CURSOR_SECRET));
    expect(asA.nearest).not.toContain("Ždárský Oldřich");
    expect(await search(h.actors().advisorA, "zdarsky")).toEqual([]);
    expect(await search(h.actors().ownerY, "dvorak")).toEqual([]);
  });

  it("QA-04: lists clients in Czech alphabetical order (C < Č < H < Ch, Z < Ž)", async () => {
    const order = [names.cibulka, names.capek, names.chalupa, names.zeman, names.zdarsky];
    const rows = (await allPages(h.actors().manager)).map((row) => row.id).filter((id) => order.includes(id));
    expect(rows).toEqual(order);
  });
});

describe("clients: figures per row", () => {
  it("counts policies, active premium and the nearest notice deadline from the client's policies", async () => {
    const w = h.world();
    const insurer = await qaInsurer(h.owner(), w.orgX);
    const name = `Figury ${randomUUID().slice(0, 6)}`;
    const client = await person(h.actors().manager, w.advisorIdA, name);
    const [p1, p2, p3] = await qaPolicies(h.owner(), w.orgX, insurer, [
      { advisorId: w.advisorIdA, premiumMinor: 100_000n, noticeDeadline: "2027-03-01" },
      { advisorId: w.advisorIdA, premiumMinor: 250_000n, noticeDeadline: "2027-01-15" },
      { advisorId: w.advisorIdA, premiumMinor: 999_900n, status: "ended" },
    ]);
    await h.owner().policy.updateMany({ where: { id: { in: [p1 ?? "", p2 ?? "", p3 ?? ""] } }, data: { clientId: client } });
    const row = unwrap(await listClients(h.db(), h.actors().manager, name, null, CURSOR_SECRET)).rows.find((item) => item.id === client);
    expect(row).toMatchObject({ policyCount: 3, activePolicyCount: 2, premiumMinor: 350_000, nextNoticeDeadline: "2027-01-15" });
    const detail = unwrap(await getClientDetail(h.db(), h.actors().manager, client));
    expect(detail.policies.map((policy) => policy.id)).toEqual([p2, p1, p3]);
  });
});

describe("clients: create, edit, roles and tenants", () => {
  it("creates and edits with a version check; an advisor cannot hand a client to a colleague", async () => {
    const w = h.world();
    const a = h.actors();
    const id = await person(a.advisorA, w.advisorIdA, "Vlastní Klientka");
    const input = { id, version: 1, advisorId: w.advisorIdA, client: { kind: "person", displayName: "Vlastní Klientka Nová", ico: "", email: "eva@example.com", phone: "" } };
    expect(await updateClient(h.db(), a.advisorA, input)).toEqual({ ok: true, value: { id } });
    expect(await updateClient(h.db(), a.manager, input)).toEqual({ ok: false, code: "VERSION_CONFLICT" });
    expect(await updateClient(h.db(), a.advisorA, { ...input, version: 2, advisorId: w.advisorIdB })).toMatchObject({ ok: false, fieldErrors: { advisorId: ["advisor_own"] } });
    // A colleague's client is invisible to advisor B (RLS), so it is not found rather than refused.
    expect(await updateClient(h.db(), a.advisorB, { ...input, version: 2, advisorId: w.advisorIdB })).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await updateClient(h.db(), a.ownerY, { ...input, version: 2, advisorId: w.houseY })).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await updateClient(h.db(), a.forged, { ...input, version: 2, advisorId: w.advisorIdA })).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await h.owner().client.findUnique({ where: { id }, select: { displayName: true, version: true, advisorId: true } })).toEqual({
      displayName: "Vlastní Klientka Nová",
      version: 2,
      advisorId: w.advisorIdA,
    });
  });

  it("refuses another tenant's or an inactive advisor on create", async () => {
    const w = h.world();
    const client = { kind: "person", displayName: "Někdo", ico: "", email: "", phone: "" };
    expect(await createClient(h.db(), h.actors().manager, { advisorId: w.houseY, client })).toMatchObject({ ok: false, fieldErrors: { advisorId: ["advisor_required"] } });
    const inactive = await h.owner().advisor.create({ data: { orgId: w.orgX, displayName: "Neaktivní", active: false } });
    expect(await createClient(h.db(), h.actors().manager, { advisorId: inactive.id, client })).toMatchObject({ ok: false, fieldErrors: { advisorId: ["advisor_required"] } });
  });

  it("QA-03: moving a client to another advisor keeps the old advisor's policies readable", async () => {
    const w = h.world();
    const insurer = await qaInsurer(h.owner(), w.orgX);
    const [policy = ""] = await qaPolicies(h.owner(), w.orgX, insurer, [{ advisorId: w.advisorIdA }]);
    const client = await h.owner().policy.findUniqueOrThrow({ where: { id: policy }, select: { clientId: true } });
    const moved = await updateClient(h.db(), h.actors().manager, {
      id: client.clientId,
      version: 1,
      advisorId: w.advisorIdB,
      client: { kind: "person", displayName: "Přesunutý Klient", ico: "", email: "", phone: "" },
    });
    expect(moved.ok).toBe(true);
    const page = await listPolicies(h.db(), h.actors().advisorA, { ...DEFAULT_BOOK_FILTER, insurer: [insurer] }, null, { cursorSecret: CURSOR_SECRET, today: TODAY }).catch((error: unknown) => ({
      thrown: String(error),
    }));
    expect(page).toMatchObject({ ok: true });
  });
});
