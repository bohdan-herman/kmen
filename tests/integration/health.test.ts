import { afterEach, describe, expect, it, vi } from "vitest";

import { createDb } from "@/server/db/client";
import { checkDatabase } from "@/server/db/health";

import { appDatabaseUrl, createOwnerDb } from "../support/db";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("checkDatabase", () => {
  it("reports up when kmen_app can switch to kmen_user", async () => {
    const db = createDb(appDatabaseUrl());
    try {
      expect(await checkDatabase(db)).toBe("up");
    } finally {
      await db.$disconnect();
    }
  });

  it("stays up while organisations exist, because RLS shows none of them without a user", async () => {
    const owner = createOwnerDb();
    const db = createDb(appDatabaseUrl());
    const user = await owner.user.create({ data: { name: "Health", email: `health-${crypto.randomUUID()}@example.com` } });
    try {
      await owner.organization.create({ data: { name: "Hidden", createdById: user.id } });
      expect(await checkDatabase(db)).toBe("up");
    } finally {
      await owner.organization.deleteMany({ where: { createdById: user.id } });
      await owner.user.delete({ where: { id: user.id } });
      await Promise.all([owner.$disconnect(), db.$disconnect()]);
    }
  });

  it("reports down and logs no credentials when the database rejects the login", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const wrongPassword = appDatabaseUrl().replace(/:[^:@/]+@/, ":wrong-password@");
    const db = createDb(wrongPassword);
    try {
      expect(await checkDatabase(db)).toBe("down");
    } finally {
      await db.$disconnect();
    }
    expect(warn).toHaveBeenCalledOnce();
    const line = String(warn.mock.calls[0]?.[0]);
    expect(JSON.parse(line)).toMatchObject({ level: "warn", event: "db.health_check_failed" });
    expect(line).not.toContain("wrong-password");
    expect(line).not.toContain("kmen_app");
  });
});
