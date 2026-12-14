import { describe, expect, it } from "vitest";

import { MAX_CURSOR_LENGTH, signCursor, verifyCursor } from "@/server/security/cursor";

/**
 * Keyset cursors are signed (T-IN-05): a client can hand back only a cursor
 * the server issued, for the same scope (org and filter).
 */

const SECRET = "test-secret-of-sufficient-length-0123456789";

describe("signed keyset cursors", () => {
  it("round-trips the payload for the same scope", async () => {
    const cursor = await signCursor(SECRET, "book:org-1", { v: "2027-01-14", id: "a" });
    expect(cursor.length).toBeLessThanOrEqual(MAX_CURSOR_LENGTH);
    expect(await verifyCursor(SECRET, "book:org-1", cursor)).toEqual({ v: "2027-01-14", id: "a" });
  });

  it("rejects another scope, another secret and any tampering", async () => {
    const cursor = await signCursor(SECRET, "book:org-1", { v: null, id: "a" });
    expect(await verifyCursor(SECRET, "book:org-2", cursor)).toBeNull();
    expect(await verifyCursor(`${SECRET}x`, "book:org-1", cursor)).toBeNull();
    const [body = "", mac = ""] = cursor.split(".");
    const forged = `${body.slice(0, -2)}${body.endsWith("A") ? "B" : "A"}${body.slice(-1)}.${mac}`;
    expect(await verifyCursor(SECRET, "book:org-1", forged)).toBeNull();
  });

  it("stays the same length however long the scope is (QA-02)", async () => {
    const short = await signCursor(SECRET, "book:org-1", { v: null, id: "a" });
    const long = await signCursor(SECRET, `book:org-1:${"0191f6c2-0000-7000-8000-000000000000,".repeat(40)}`, { v: null, id: "a" });
    expect(long.length).toBe(short.length);
  });

  it("rejects malformed and oversized input without throwing", async () => {
    for (const bad of ["", ".", "abc", "a.b.c", "%%%.###", "x".repeat(MAX_CURSOR_LENGTH + 1)]) {
      expect(await verifyCursor(SECRET, "book:org-1", bad)).toBeNull();
    }
  });
});
