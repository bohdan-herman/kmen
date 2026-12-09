import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { INVITATION_STORAGE_KEY, InvitationGate } from "@/features/orgs/components/invitation-gate";
import { invitationGateCopy } from "@/features/orgs/server/copy";
import cs from "@/i18n/messages/cs.json";

const TOKEN = "B".repeat(43);
const VALID = {
  status: "valid",
  orgName: "Javor & Partneři s.r.o.",
  inviterName: "Petra Dvořáková",
  role: "advisor",
  advisorName: "Tomáš Krejčí",
  expiresAt: new Date("2026-12-16T10:00:00Z"),
} as const;

describe("InvitationGate", () => {
  const replaceState = vi.spyOn(window.history, "replaceState");

  beforeEach(() => {
    window.location.hash = TOKEN;
  });

  afterEach(() => {
    replaceState.mockClear();
    window.location.hash = "";
    window.sessionStorage.clear();
  });

  function renderGate({
    signedIn = false,
    preview = vi.fn().mockResolvedValue({ ok: true, value: VALID }),
    accept = vi.fn().mockResolvedValue({ ok: true, value: null }),
  } = {}) {
    render(
      <InvitationGate
        copy={invitationGateCopy({ locale: "cs", messages: cs }, signedIn)}
        locale="cs"
        signedIn={signedIn}
        signIn={<p>sign-in slot</p>}
        account={<p>account slot</p>}
        preview={preview}
        accept={accept}
      />,
    );
    return { preview, accept };
  }

  it("reads the token from the fragment, strips it from the address bar and keeps it for this tab", async () => {
    const { preview } = renderGate();
    expect(screen.getByRole("status")).toHaveTextContent(cs.Invite.checking);
    expect(await screen.findByText("Javor & Partneři s.r.o.")).toHaveClass("font-medium");
    expect(screen.getByText("Tomáš Krejčí")).toHaveClass("whitespace-nowrap");
    expect(preview).toHaveBeenCalledWith(TOKEN);
    expect(replaceState).toHaveBeenCalledWith(null, "", "/");
    expect(window.sessionStorage.getItem(INVITATION_STORAGE_KEY)).toBe(TOKEN);
    expect(screen.getByText("sign-in slot")).toBeInTheDocument();
  });

  it("comes back from sign-in without a fragment and finds the token in session storage", async () => {
    window.location.hash = "";
    window.sessionStorage.setItem(INVITATION_STORAGE_KEY, TOKEN);
    const { preview, accept } = renderGate({ signedIn: true });
    await userEvent.click(await screen.findByRole("button", { name: cs.Invite.accept }));
    expect(preview).toHaveBeenCalledWith(TOKEN);
    expect(accept).toHaveBeenCalledWith(TOKEN);
    expect(screen.getByText("account slot")).toBeInTheDocument();
    expect(window.sessionStorage.getItem(INVITATION_STORAGE_KEY)).toBeNull();
  });

  it("calls a malformed link invalid without asking the server", async () => {
    window.location.hash = "not-a-real-token";
    const { preview } = renderGate();
    expect(await screen.findByRole("alert")).toHaveTextContent(cs.Invite.invalid);
    expect(preview).not.toHaveBeenCalled();
    expect(screen.getByRole("link", { name: cs.Auth.signIn })).toHaveAttribute("href", "/sign-in");
  });

  it("explains expired and used links and forgets them", async () => {
    renderGate({ preview: vi.fn().mockResolvedValue({ ok: true, value: { status: "expired", expiresAt: new Date("2026-12-01T10:00:00Z") } }) });
    expect(await screen.findByRole("alert")).toHaveTextContent("Pozvánka vypršela 1. 12. 2026.");
    expect(window.sessionStorage.getItem(INVITATION_STORAGE_KEY)).toBeNull();
  });

  it("offers the app to a signed-in visitor with a used link", async () => {
    renderGate({ signedIn: true, preview: vi.fn().mockResolvedValue({ ok: true, value: { status: "used" } }) });
    expect(await screen.findByRole("alert")).toHaveTextContent(cs.Invite.used);
    expect(screen.getByRole("link", { name: cs.Invite.goToApp })).toHaveAttribute("href", "/app");
  });

  it("keeps the link when the check itself fails", async () => {
    renderGate({ preview: vi.fn().mockResolvedValue({ ok: false, code: "RATE_LIMITED" }) });
    expect(await screen.findByRole("alert")).toHaveTextContent(cs.Invite.unavailable);
    expect(window.sessionStorage.getItem(INVITATION_STORAGE_KEY)).toBe(TOKEN);
  });
});
