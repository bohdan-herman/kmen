import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { InviteDialog } from "@/features/orgs/components/invite-dialog";
import { RemoveMember, RevokeInvitation, RoleMenu } from "@/features/orgs/components/member-actions";
import { SectionStatus } from "@/features/orgs/components/section-status";
import cs from "@/i18n/messages/cs.json";

function wrap(children: ReactNode) {
  return render(
    <NextIntlClientProvider locale="cs" messages={cs}>
      <SectionStatus>{children}</SectionStatus>
    </NextIntlClientProvider>,
  );
}

/** Replaces only the clipboard: a copied navigator object would lose `onLine` and read as offline. */
function stubClipboard(writeText: (text: string) => Promise<void>) {
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

function roleMenu(updateRole = vi.fn().mockResolvedValue({ ok: true, value: null }), role: "owner" | "manager" | "advisor" = "advisor") {
  wrap(<RoleMenu orgId="o" membershipId="m" name="Jana Horáková" role={role} hasAdvisorIdentity isDisabled={false} updateRole={updateRole} />);
  return updateRole;
}

describe("RoleMenu (04-screens §11.1)", () => {
  it("never changes the role from a letter typed on the closed control (M1 review B2)", async () => {
    const updateRole = roleMenu();
    const trigger = screen.getByRole("button", { name: /Role pro Jana Horáková/ });
    trigger.focus();
    await userEvent.keyboard("vmp");
    expect(updateRole).not.toHaveBeenCalled();
    expect(trigger).toHaveTextContent("Poradce");
  });

  it("applies a role chosen in the opened list and shows the result with Undo", async () => {
    const updateRole = roleMenu();
    await userEvent.click(screen.getByRole("button", { name: /Role pro Jana Horáková/ }));
    await userEvent.click(screen.getByRole("menuitemradio", { name: "Manažer" }));
    expect(updateRole).toHaveBeenCalledWith("o", { membershipId: "m", role: "manager" });
    expect(await screen.findByText("Role změněna na Manažer.")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Zpět" }));
    expect(updateRole).toHaveBeenLastCalledWith("o", { membershipId: "m", role: "advisor" });
    expect(screen.getByRole("button", { name: /Role pro Jana Horáková/ })).toHaveTextContent("Poradce");
  });

  it("asks before making someone an owner, and does nothing when cancelled", async () => {
    const updateRole = roleMenu();
    await userEvent.click(screen.getByRole("button", { name: /Role pro Jana Horáková/ }));
    await userEvent.click(screen.getByRole("menuitemradio", { name: "Vlastník" }));
    const dialog = screen.getByRole("alertdialog", { name: "Přidat vlastníka?" });
    expect(dialog).toHaveTextContent("Jana Horáková bude moct spravovat členy, smazat organizaci a odebrat i vás.");
    await userEvent.click(within(dialog).getByRole("button", { name: "Zrušit" }));
    expect(updateRole).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: /Role pro Jana Horáková/ }));
    await userEvent.click(screen.getByRole("menuitemradio", { name: "Vlastník" }));
    await userEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Udělat vlastníkem" }));
    expect(updateRole).toHaveBeenCalledWith("o", { membershipId: "m", role: "owner" });
  });

  it("rolls back and says why when the change is refused", async () => {
    roleMenu(vi.fn().mockResolvedValue({ ok: false, code: "LAST_OWNER" }), "owner");
    await userEvent.click(screen.getByRole("button", { name: /Role pro Jana Horáková/ }));
    await userEvent.click(screen.getByRole("menuitemradio", { name: "Manažer" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(cs.Members.lastOwner);
    expect(screen.getByRole("button", { name: /Role pro Jana Horáková/ })).toHaveTextContent("Vlastník");
  });
});

describe("RemoveMember", () => {
  it("asks first with the consequence, and reports success visibly in the section", async () => {
    const remove = vi.fn().mockResolvedValueOnce({ ok: false, code: "LAST_OWNER" }).mockResolvedValue({ ok: true, value: null });
    wrap(<RemoveMember orgId="o" membershipId="m" name="Tomáš Krejčí" isDisabled={false} remove={remove} />);
    await userEvent.click(screen.getByRole("button", { name: "Odebrat Tomáš Krejčí" }));
    const dialog = screen.getByRole("alertdialog", { name: "Odebrat člena?" });
    expect(dialog).toHaveTextContent("Tomáš Krejčí ztratí přístup do organizace.");
    await userEvent.click(within(dialog).getByRole("button", { name: "Odebrat člena" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(cs.Members.lastOwner);
    await userEvent.click(within(dialog).getByRole("button", { name: "Odebrat člena" }));
    expect(await screen.findByText("Člen odebrán: Tomáš Krejčí.")).toBeVisible();
  });
});

describe("RevokeInvitation", () => {
  it("shows the revocation in place, not only to screen readers", async () => {
    const revoke = vi.fn().mockResolvedValue({ ok: true, value: null });
    wrap(<RevokeInvitation orgId="o" invitationId="i" label="Ondřej Svoboda" isDisabled={false} revoke={revoke} />);
    await userEvent.click(screen.getByRole("button", { name: "Zrušit pozvánku" }));
    expect(await screen.findByText("Pozvánka zrušena: Ondřej Svoboda.")).toBeVisible();
  });
});

describe("InviteDialog", () => {
  async function openAndCreate(create = vi.fn().mockResolvedValue({ ok: true, value: { url: "https://kmen.example.dev/invite#token" } })) {
    wrap(<InviteDialog orgId="o" advisors={[]} isDisabled={false} create={create} />);
    await userEvent.click(screen.getByRole("button", { name: "Pozvat" }));
    return create;
  }

  it("starts as an advisor invitation with focus on the role, and explains a missing advisor name", async () => {
    const create = await openAndCreate();
    const dialog = screen.getByRole("dialog", { name: "Nová pozvánka" });
    expect(within(dialog).getByRole("button", { name: /Role/ })).toHaveFocus();
    expect(within(dialog).getByRole("button", { name: /Role/ })).toHaveTextContent("Poradce");
    await userEvent.click(within(dialog).getByRole("button", { name: "Vytvořit odkaz" }));
    expect(within(dialog).getByText(cs.Members.inviteAdvisorNameMissing)).toBeInTheDocument();
    expect(create).not.toHaveBeenCalled();
    await userEvent.type(within(dialog).getByLabelText(cs.Members.inviteNewAdvisorName), "Tomáš Krejčí");
    await userEvent.click(within(dialog).getByRole("button", { name: "Vytvořit odkaz" }));
    expect(create).toHaveBeenCalledWith("o", { role: "advisor", newAdvisorName: "Tomáš Krejčí", label: "" });
  });

  it("sends the optional «Pro koho» label, limited to 80 characters", async () => {
    const create = await openAndCreate();
    const dialog = screen.getByRole("dialog", { name: "Nová pozvánka" });
    const label = within(dialog).getByLabelText(new RegExp(cs.Members.inviteLabel));
    expect(label).toHaveAttribute("maxLength", "80");
    expect(label).toHaveAccessibleDescription(cs.Members.inviteLabelDescription);
    await userEvent.type(within(dialog).getByLabelText(cs.Members.inviteNewAdvisorName), "Tomáš Krejčí");
    await userEvent.type(label, "Lenka Marková");
    await userEvent.click(within(dialog).getByRole("button", { name: "Vytvořit odkaz" }));
    expect(create).toHaveBeenCalledWith("o", { role: "advisor", newAdvisorName: "Tomáš Krejčí", label: "Lenka Marková" });
  });

  it("shows the whole link once, with copying as the focused primary action", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    stubClipboard(writeText);
    await openAndCreate();
    await userEvent.type(screen.getByLabelText(cs.Members.inviteNewAdvisorName), "Tomáš Krejčí");
    await userEvent.click(screen.getByRole("button", { name: "Vytvořit odkaz" }));
    const dialog = await screen.findByRole("dialog", { name: "Odkaz je připravený" });
    expect(within(dialog).getByTestId("invite-link")).toHaveTextContent("https://kmen.example.dev/invite#token");
    const copy = within(dialog).getByRole("button", { name: "Kopírovat odkaz" });
    expect(copy).toHaveFocus();
    await userEvent.click(copy);
    expect(writeText).toHaveBeenCalledWith("https://kmen.example.dev/invite#token");
    expect(await within(dialog).findByRole("button", { name: "Zkopírováno" })).toBeInTheDocument();
  });

  it("selects the link and says how to copy it when the clipboard is refused", async () => {
    stubClipboard(vi.fn().mockRejectedValue(new Error("denied")));
    await openAndCreate();
    await userEvent.type(screen.getByLabelText(cs.Members.inviteNewAdvisorName), "Tomáš Krejčí");
    await userEvent.click(screen.getByRole("button", { name: "Vytvořit odkaz" }));
    await userEvent.click(await screen.findByRole("button", { name: "Kopírovat odkaz" }));
    expect(await screen.findByText(cs.Members.copyFailed)).toBeInTheDocument();
    await act(() => Promise.resolve());
    expect(window.getSelection()?.toString()).toBe("https://kmen.example.dev/invite#token");
  });

  it("explains a refused invitation", async () => {
    await openAndCreate(vi.fn().mockResolvedValue({ ok: false, code: "VALIDATION" }));
    await userEvent.click(screen.getByRole("button", { name: /Role/ }));
    await userEvent.click(screen.getByRole("option", { name: "Manažer" }));
    await userEvent.click(screen.getByRole("button", { name: "Vytvořit odkaz" }));
    expect(await screen.findByText(cs.Members.inviteFailed)).toBeInTheDocument();
  });
});
