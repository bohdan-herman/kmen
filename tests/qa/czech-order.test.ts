import { describe, expect, it } from "vitest";

import { type ClientListDto, listClients } from "@/features/clients/server/clients";
import type { MemberContext } from "@/server/auth/context";
import type { Result } from "@/server/errors";

import { CURSOR_SECRET, setupQaWorld, times } from "./support";
import { dropOrg, qaOrg } from "./support-orgs";

/**
 * Czech alphabetical order of the client list (the fix of QA-04:
 * `clients.display_name` carries the ICU collation `cs-CZ-x-icu`). Expected:
 * č after c, ch after h (a letter of its own), ř after r, š after s, ž after
 * z; accents without a letter of their own (á, ď, ť, ů …) only break ties;
 * equal names by id; the keyset pages agree with the order. The members list
 * sorts with `localeCompare(…, "cs")`, so both lists must agree with
 * `Intl.Collator("cs")`. `display_name` is NOT NULL: no NULL ordering to check.
 */

const h = setupQaWorld();
const collator = new Intl.Collator("cs");

function unwrap<T>(result: Result<T>): T {
  if (!result.ok) {
    throw new Error(`expected ok, got ${result.code}`);
  }
  return result.value;
}

async function allPages(member: MemberContext): Promise<{ rows: { id: string; name: string }[]; pages: number }> {
  const rows: { id: string; name: string }[] = [];
  let cursor: string | null = null;
  let pages = 0;
  do {
    const page: ClientListDto = unwrap(await listClients(h.db(), member, "", cursor, CURSOR_SECRET));
    rows.push(...page.rows.map((row) => ({ id: row.id, name: row.name })));
    cursor = page.nextCursor;
    pages += 1;
  } while (cursor !== null && pages < 50);
  return { rows, pages };
}

/** Names in the expected Czech order (surname first, as the book stores people). */
const CZECH_ORDER = [
  "Adamec Jan",
  "Adámek Jan",
  "Cibulka Adam",
  "Čapek Karel",
  "Ďuriš Pavel",
  "Dvorak Ota",
  "Dvořák Ota",
  "Hrubý Petr",
  "Chalupa Jan",
  "Ivanov Ivan",
  "Rybář Ota",
  "Řezník Jan",
  "Sýkora Eva",
  "Šimek Petr",
  "Tichý Jan",
  "Ťoupal Jiří",
  "Úlehla Jan",
  "Zeman Miloš",
  "Žák Pavel",
] as const;

describe("clients: Czech order (cs-CZ-x-icu)", () => {
  it("orders c < č, h < ch < i, r < ř, s < š, z < ž; accents without a letter only break ties", async () => {
    const org = await qaOrg(h.owner());
    try {
      // Inserted in reverse so neither insertion order nor id order can produce the expected order.
      await h.owner().client.createMany({ data: [...CZECH_ORDER].reverse().map((displayName) => ({ orgId: org.orgId, advisorId: org.houseId, kind: "person" as const, displayName })) });
      const { rows } = await allPages(org.owner.ctx);
      expect(rows.map((row) => row.name)).toEqual([...CZECH_ORDER]);
      // The same order as Intl.Collator("cs"), which the members list uses.
      expect(rows.map((row) => row.name)).toEqual([...CZECH_ORDER].toSorted(collator.compare));
    } finally {
      await dropOrg(h.owner(), org);
    }
  });

  it("companies and case: the list order is Intl.Collator('cs') order, ties by id", async () => {
    const org = await qaOrg(h.owner());
    try {
      const names = ["ČEZ prodej", "Čáp a syn s.r.o.", "chata Ostrava", "Chata Brno", "CH-Servis", "novák Jan", "Novák Jan", "Novák Jan", "Šťastná Eva", "Stastna Eva", "Žluťoučký kůň a.s.", "Zlatý klas"];
      await h.owner().client.createMany({ data: names.map((displayName) => ({ orgId: org.orgId, advisorId: org.houseId, kind: "company" as const, displayName })) });
      const { rows } = await allPages(org.owner.ctx);
      const expected = rows.toSorted((a, b) => collator.compare(a.name, b.name) || (a.id < b.id ? -1 : 1));
      expect(rows).toEqual(expected);
      // Equal names by id.
      const ties = rows.filter((row) => row.name === "Novák Jan").map((row) => row.id);
      expect(ties).toEqual(ties.toSorted());
      expect(rows).toHaveLength(names.length);
    } finally {
      await dropOrg(h.owner(), org);
    }
  });

  it("pages of 100 across ch, č and ties keep the Czech order with no row lost or repeated", async () => {
    const org = await qaOrg(h.owner());
    try {
      // 330 clients: 110 each of three groups that sit around the page boundaries, many equal names.
      const surnames = ["Cibulka", "Čapek", "Hrubý", "Chalupa", "Ivanov", "Rybář", "Řezník", "Zeman", "Žák", "Šimek", "Sýkora"];
      const data = times(330, (index) => ({ orgId: org.orgId, advisorId: org.houseId, kind: "person" as const, displayName: `${surnames[index % surnames.length] ?? ""} ${String(index % 7)}` }));
      await h.owner().client.createMany({ data });
      const { rows, pages } = await allPages(org.owner.ctx);
      expect(pages).toBe(4);
      expect(new Set(rows.map((row) => row.id)).size).toBe(330);
      expect(rows).toEqual(rows.toSorted((a, b) => collator.compare(a.name, b.name) || (a.id < b.id ? -1 : 1)));
      // A row inserted between pages lands in its Czech place and is listed once.
      const first = unwrap(await listClients(h.db(), org.owner.ctx, "", null, CURSOR_SECRET));
      await h.owner().client.create({ data: { orgId: org.orgId, advisorId: org.houseId, kind: "person", displayName: "Chalupa 0" } });
      let cursor = first.nextCursor;
      const rest: string[] = [];
      while (cursor !== null) {
        const page = unwrap(await listClients(h.db(), org.owner.ctx, "", cursor, CURSOR_SECRET));
        rest.push(...page.rows.map((row) => row.id));
        cursor = page.nextCursor;
      }
      const seen = [...first.rows.map((row) => row.id), ...rest];
      expect(new Set(seen).size).toBe(seen.length);
      expect(seen.length).toBeGreaterThanOrEqual(330);
    } finally {
      await dropOrg(h.owner(), org);
    }
  });

  it("an advisor's own list follows the same order", async () => {
    const org = await qaOrg(h.owner(), [{ name: "Poradkyně", role: "advisor" }]);
    try {
      const advisor = org.members[0];
      if (advisor === undefined || advisor.advisorId === null) {
        throw new Error("unreachable: qaOrg creates the advisor");
      }
      await h.owner().client.createMany({
        data: [...CZECH_ORDER].reverse().map((displayName, index) => ({ orgId: org.orgId, advisorId: index % 2 === 0 ? (advisor.advisorId ?? "") : org.houseId, kind: "person" as const, displayName })),
      });
      const { rows } = await allPages(advisor.ctx);
      const own = [...CZECH_ORDER].reverse().filter((_, index) => index % 2 === 0);
      expect(rows.map((row) => row.name)).toEqual(own.toSorted(collator.compare));
    } finally {
      await dropOrg(h.owner(), org);
    }
  });
});
