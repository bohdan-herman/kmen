import { describe, expect, it, vi } from "vitest";

import { allowAttempt, allowAuthAttempt, clientIp } from "@/server/security/rate-limit";
import { randomToken, sha256Hex } from "@/server/security/tokens";
import { safeNextPath } from "@/shared/auth/next-path";
import { isBreachedPassword, missingPasswordCharacters, PASSWORD_MIN_LENGTH } from "@/shared/auth/password-policy";

describe("password policy", () => {
  it("requires 12 characters and counts what is missing", () => {
    expect(PASSWORD_MIN_LENGTH).toBe(12);
    expect(missingPasswordCharacters("short")).toBe(7);
    expect(missingPasswordCharacters("long enough!")).toBe(0);
  });

  it("recognises breached passwords regardless of case and surrounding spaces", () => {
    expect(isBreachedPassword("Password1234")).toBe(true);
    expect(isBreachedPassword("  heslo1234567 ")).toBe(true);
    expect(isBreachedPassword("kůň skáče přes 3 ploty")).toBe(false);
  });
});

describe("safeNextPath", () => {
  it.each([
    ["/app/0191f6c2-0000-7000-8000-000000000000/inbox?group=lip", "/app/0191f6c2-0000-7000-8000-000000000000/inbox?group=lip"],
    ["/invite", "/invite"],
  ])("keeps the same-site path %s", (next, expected) => {
    expect(safeNextPath(next)).toBe(expected);
  });

  it.each([null, undefined, "", "https://evil.example", "//evil.example", "/\\evil.example", "javascript:alert(1)", "/app/../evil", "/settings", "/invitex"])(
    "falls back to /app for %s",
    (next) => {
      expect(safeNextPath(next)).toBe("/app");
    },
  );
});

describe("safeNextPath against control characters (SEC-03)", () => {
  // The WHATWG URL parser removes tab and newline, so these resolve to another origin.
  it.each(["/\t/evil.example", "/\n/evil.example", "/\r/evil.example", "/\u0000/evil.example", "/\u007f/evil.example", "/app\t"])("falls back to /app for %j", (next) => {
    expect(safeNextPath(next)).toBe("/app");
  });

  it("keeps the query and the fragment of an allowed path", () => {
    expect(safeNextPath("/app/x/book?q=1#top")).toBe("/app/x/book?q=1#top");
  });
});

describe("tokens", () => {
  it("are 43 base64url characters and unique", () => {
    const tokens = new Set(Array.from({ length: 50 }, randomToken));
    expect(tokens.size).toBe(50);
    for (const token of tokens) {
      expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    }
  });

  it("hash to lower-case hex SHA-256", async () => {
    expect(await sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });
});

describe("allowAuthAttempt", () => {
  it("limits per client IP from cf-connecting-ip", async () => {
    const limit = vi.fn<RateLimit["limit"]>().mockResolvedValue({ success: false });
    const request = new Request("https://kmen.example.dev/api/auth/sign-in/email", {
      method: "POST",
      headers: { "cf-connecting-ip": "203.0.113.7" },
    });
    expect(await allowAuthAttempt({ limit }, request)).toBe(false);
    expect(limit).toHaveBeenCalledWith({ key: "auth:203.0.113.7" });
  });

  it("limits other keys the same way, and groups clients without an IP header", async () => {
    const limit = vi.fn<RateLimit["limit"]>().mockResolvedValue({ success: true });
    expect(await allowAttempt({ limit }, "reset-issue:user-1")).toBe(true);
    expect(limit).toHaveBeenCalledWith({ key: "reset-issue:user-1" });
    expect(clientIp(new Headers())).toBe("unknown");
  });
});

describe("oneTimeTokenSchema", () => {
  it("accepts exactly 43 base64url characters", async () => {
    const { oneTimeTokenSchema } = await import("@/shared/auth/one-time-token");
    expect(oneTimeTokenSchema.safeParse("A".repeat(43)).success).toBe(true);
    expect(oneTimeTokenSchema.safeParse("A".repeat(42)).success).toBe(false);
    expect(oneTimeTokenSchema.safeParse(`${"A".repeat(42)}/`).success).toBe(false);
    expect(oneTimeTokenSchema.safeParse("x' OR 1=1 --").success).toBe(false);
  });
});

describe("toAsciiEmail", () => {
  it("turns a Czech internationalised domain into its ASCII form and trims", async () => {
    const { toAsciiEmail } = await import("@/shared/auth/email");
    expect(toAsciiEmail("  petra@javor-partneři.cz ")).toBe("petra@xn--javor-partnei-frc.cz");
    expect(toAsciiEmail("Petra@Javor.CZ")).toBe("Petra@javor.cz");
  });

  it("leaves what it cannot parse for the server to reject", async () => {
    const { toAsciiEmail } = await import("@/shared/auth/email");
    expect(toAsciiEmail("petra@")).toBe("petra@");
    expect(toAsciiEmail("no-at-sign")).toBe("no-at-sign");
    expect(toAsciiEmail("a@b c")).toBe("a@b c");
  });
});
