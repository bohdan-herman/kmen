import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import { InviteDialog } from "@/features/orgs/components/invite-dialog";
import { RemoveMember, RoleSelect } from "@/features/orgs/components/member-actions";
import cs from "@/i18n/messages/cs.json";

function wrap(children: ReactNode) {
  return render(
    <NextIntlClientProvider locale="cs" messages={cs}>
      {children}
    </NextIntlClientProvider>,
  );
}

describe("RoleSelect", () => {
  it("changes the role at once and announces it", async () => {
    const updateRole = vi.fn().mockResolvedValue({ ok: true, value: null });
    wrap(<RoleSelect orgId="o" membershipId="m" name="Jana" role="advisor" hasAdvisorIdentity isDisabled={false} updateRole={updateRole} />);
    await userEvent.click(screen.getByRole("button", { name: /Role pro Jana/ }));
    await userEvent.click(screen.getByRole("option", { name: "Manažer" }));
    expect(updateRole).toHaveBeenCalledWith("o", { membershipId: "m", role: "manager" });
    expect(await screen.findByText(cs.Members.roleChanged)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Role pro Jana/ })).toHaveTextContent("Manažer");
  });

  it("rolls back and says why when the change is refused", async () => {
    const updateRole = vi.fn().mockResolvedValue({ ok: false, code: "LAST_OWNER" });
    wrap(<RoleSelect orgId="o" membershipId="m" name="Petra" role="owner" hasAdvisorIdentity={false} isDisabled={false} updateRole={updateRole} />);
    await userEvent.click(screen.getByRole("button", { name: /Role pro Petra/ }));
    expect(screen.queryByRole("option", { name: "Poradce" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("option", { name: "Manažer" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(cs.Members.lastOwner);
    expect(screen.getByRole("button", { name: /Role pro Petra/ })).toHaveTextContent("Vlastník");
  });
});

describe("RemoveMember", () => {
  it("asks first, restating the consequence, and keeps the dialog open with the reason on failure", async () => {
    const remove = vi.fn().mockResolvedValue({ ok: false, code: "LAST_OWNER" });
    wrap(<RemoveMember orgId="o" orgName="Javor" membershipId="m" name="Petra" isDisabled={false} remove={remove} />);
    await userEvent.click(screen.getByRole("button", { name: "Odebrat Petra" }));
    const dialog = screen.getByRole("alertdialog");
    expect(within(dialog).getByText("Petra ztratí přístup. Data, která v Javor vytvořil(a), zůstanou.")).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Odebrat člena" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(cs.Members.lastOwner);
    expect(remove).toHaveBeenCalledWith("o", { membershipId: "m" });
  });
});

describe("InviteDialog", () => {
  it("creates an advisor link for a new advisor and shows it once with the copy button", async () => {
    const create = vi.fn().mockResolvedValue({ ok: true, value: { url: "https://kmen.example.dev/invite/token" } });
    wrap(<InviteDialog orgId="o" orgName="Javor" advisors={[]} isDisabled={false} create={create} />);
    await userEvent.click(screen.getByRole("button", { name: "Pozvat" }));
    const dialog = screen.getByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: /Role/ }));
    await userEvent.click(screen.getByRole("option", { name: "Poradce" }));
    await userEvent.click(within(dialog).getByRole("button", { name: "Vytvořit odkaz" }));
    expect(within(dialog).getByText(cs.Members.inviteNewAdvisorName, { selector: "p" })).toBeInTheDocument();
    expect(create).not.toHaveBeenCalled();
    await userEvent.type(within(dialog).getByLabelText(cs.Members.inviteNewAdvisorName), "Tomáš Krejčí");
    await userEvent.click(within(dialog).getByRole("button", { name: "Vytvořit odkaz" }));
    expect(create).toHaveBeenCalledWith("o", { role: "advisor", newAdvisorName: "Tomáš Krejčí" });
    const link = await within(screen.getByRole("dialog")).findByLabelText(cs.Members.inviteLinkLabel);
    expect(link).toHaveValue("https://kmen.example.dev/invite/token");
    expect(screen.getByText(cs.Members.inviteLinkNote)).toBeInTheDocument();
  });

  it("explains a refused invitation", async () => {
    const create = vi.fn().mockResolvedValue({ ok: false, code: "VALIDATION" });
    wrap(<InviteDialog orgId="o" orgName="Javor" advisors={[]} isDisabled={false} create={create} />);
    await userEvent.click(screen.getByRole("button", { name: "Pozvat" }));
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Vytvořit odkaz" }));
    expect(await screen.findByText(cs.Members.inviteFailed)).toBeInTheDocument();
  });
});
