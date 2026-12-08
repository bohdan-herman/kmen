import { getTranslations } from "next-intl/server";

import { NavLink } from "@/features/orgs/components/nav-link";
import { requireMembership } from "@/server/auth/context";

/** Settings (04-screens §11): sub-navigation by role — members and organisation for the owner, profile for everyone. */
export default async function SettingsLayout({ children, params }: LayoutProps<"/app/[orgId]/settings">) {
  const { orgId } = await params;
  const member = await requireMembership(orgId, `/app/${orgId}/settings`);
  const t = await getTranslations("Settings");
  const base = `/app/${orgId}/settings`;
  const sections = [
    ...(member.role === "owner" ? [{ href: `${base}/members`, label: t("members") }] : []),
    { href: `${base}/profile`, label: t("profile") },
    ...(member.role === "owner" && member.orgKind !== "demo" ? [{ href: `${base}/organization`, label: t("organization") }] : []),
  ];
  return (
    <div className="flex flex-col gap-6 md:flex-row md:gap-8">
      <nav aria-label={t("sections")} className="flex shrink-0 gap-1 overflow-x-auto md:w-48 md:flex-col">
        {sections.map((section) => (
          <NavLink key={section.href} href={section.href} label={section.label} variant="sidebar" icon={null} />
        ))}
      </nav>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
