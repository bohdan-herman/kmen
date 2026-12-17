import { getTranslations } from "next-intl/server";

import { NavLink } from "@/features/orgs/components/nav-link";
import { SettingsNav } from "@/features/orgs/components/settings-nav";
import { requireMembership } from "@/server/auth/context";

/** Settings (04-screens §11): sub-navigation by role — members and organisation for the owner, rules and splits for managers, profile for everyone. */
export default async function SettingsLayout({ children, params }: LayoutProps<"/app/[orgId]/settings">) {
  const { orgId } = await params;
  const member = await requireMembership(orgId, `/app/${orgId}/settings`);
  const t = await getTranslations("Settings");
  const base = `/app/${orgId}/settings`;
  const sections = [
    ...(member.role === "owner" ? [{ href: `${base}/members`, label: t("members") }] : []),
    ...(member.role === "advisor" ? [] : [{ href: `${base}/insurers`, label: t("insurers") }]),
    ...(member.role === "advisor" ? [] : [{ href: `${base}/rules`, label: t("rules") }]),
    ...(member.role === "advisor" ? [] : [{ href: `${base}/templates`, label: t("templates") }]),
    ...(member.role === "advisor" ? [] : [{ href: `${base}/splits`, label: t("splits") }]),
    { href: `${base}/profile`, label: t("profile") },
    ...(member.role === "owner" && member.orgKind !== "demo" ? [{ href: `${base}/organization`, label: t("organization") }] : []),
  ];
  // Below 1280 px a row above the page (a column beside the tablet rail leaves
  // the members table ~450 px); with a single section, no navigation at all (04 §11).
  if (sections.length < 2) {
    return children;
  }
  return (
    <div className="flex flex-col gap-6 xl:flex-row xl:gap-8">
      <SettingsNav label={t("sections")}>
        {sections.map((section) => (
          <NavLink key={section.href} href={section.href} label={section.label} variant="sidebar" icon={null} />
        ))}
      </SettingsNav>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
