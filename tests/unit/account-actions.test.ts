import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  signOut: vi.fn(),
  getRequestContext: vi.fn(),
  setCookie: vi.fn(),
  withUserTx: vi.fn(),
  redirect: vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT ${url}`);
  }),
}));

vi.mock("@/server/auth/context", () => ({
  getAuth: () => ({ api: { signOut: mocks.signOut } }),
  getRequestContext: mocks.getRequestContext,
}));
vi.mock("@/server/db/client", () => ({ getDb: () => "db" }));
vi.mock("@/server/db/tx", () => ({ withUserTx: mocks.withUserTx }));
vi.mock("next/headers", () => ({
  headers: () => Promise.resolve(new Headers({ cookie: "better-auth.session_token=abc" })),
  cookies: () => Promise.resolve({ set: mocks.setCookie }),
}));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));

const { setLocaleAction, signOutAction, switchAccountAction } = await import("@/features/account/server/actions");

function form(locale: string): FormData {
  const data = new FormData();
  data.set("locale", locale);
  return data;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("signOutAction", () => {
  it("ends the session through Better Auth with the request's cookies, then goes to sign-in", async () => {
    await expect(signOutAction()).rejects.toThrow("NEXT_REDIRECT /sign-in");
    expect(mocks.signOut).toHaveBeenCalledOnce();
    const [{ headers }] = mocks.signOut.mock.calls[0] as [{ headers: Headers }];
    expect(headers.get("cookie")).toBe("better-auth.session_token=abc");
  });
});

describe("switchAccountAction", () => {
  it("signs out and returns to the same-site page after signing in again, never off-site", async () => {
    const next = new FormData();
    next.set("next", "/invite/abc");
    await expect(switchAccountAction(next)).rejects.toThrow("NEXT_REDIRECT /sign-in?next=%2Finvite%2Fabc");
    expect(mocks.signOut).toHaveBeenCalledOnce();
    const evil = new FormData();
    evil.set("next", "https://evil.example");
    await expect(switchAccountAction(evil)).rejects.toThrow("NEXT_REDIRECT /sign-in?next=%2Fapp");
  });
});

describe("setLocaleAction", () => {
  it("ignores anything but a supported locale", async () => {
    await setLocaleAction(form("de"));
    expect(mocks.setCookie).not.toHaveBeenCalled();
  });

  it("stores the choice in an HttpOnly cookie and, when signed in, on the profile", async () => {
    mocks.getRequestContext.mockResolvedValue(null);
    await setLocaleAction(form("en"));
    expect(mocks.setCookie).toHaveBeenCalledWith("kmen-locale", "en", expect.objectContaining({ httpOnly: true, sameSite: "lax", path: "/" }));
    expect(mocks.withUserTx).not.toHaveBeenCalled();

    mocks.getRequestContext.mockResolvedValue({ userId: "u1", email: "a@b.cz", requestId: "r" });
    const update = vi.fn();
    mocks.withUserTx.mockImplementation((_db: unknown, ctx: unknown, fn: (tx: unknown) => unknown) => {
      expect(ctx).toMatchObject({ userId: "u1", orgId: null });
      return fn({ profile: { update } });
    });
    await setLocaleAction(form("cs"));
    expect(update).toHaveBeenCalledWith({ where: { id: "u1" }, data: { locale: "cs" } });
  });
});
