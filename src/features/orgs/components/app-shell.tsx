import { BookOpen, CalendarClock, FileSpreadsheet, House, Inbox, Info, Settings2, Users, Wallet } from "lucide-react";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";

import type { MemberContext } from "@/server/auth/context";
import type { Theme } from "@/shared/theme";
import { Banner } from "@/shared/ui/banner";
import { OfflineBanner } from "@/shared/ui/offline-banner";
import { ICON } from "@/shared/ui/styles";

import type { ShellDto } from "../server/organizations";
import { MoreSheet } from "./more-sheet";
import { NavLink } from "./nav-link";
import { OrgSwitcher } from "./org-switcher";
import { type MenuLink, UserMenu } from "./user-menu";

interface AppShellProps {
  member: MemberContext;
  shell: ShellDto;
  /** Account server actions, passed in by the route (features do not import each other). */
  signOut: () => Promise<void>;
  setLocale: (form: FormData) => Promise<void>;
  setTheme: (form: FormData) => Promise<void>;
  theme: Theme;
  children: ReactNode;
}

/**
 * The app shell (02 §4.2, 03 §25): sidebar ≥ 1280 px, icon rail 768–1279 px,
 * top bar and tab bar on phones. Destinations are added with their screens.
 */
export async function AppShell({ member, shell, signOut, setLocale, setTheme, theme, children }: AppShellProps) {
  const [t, tc] = await Promise.all([getTranslations("Shell"), getTranslations("Common")]);
  const base = `/app/${member.orgId}`;
  const current = shell.organizations.find((org) => org.id === member.orgId) ?? {
    id: member.orgId,
    name: member.orgName,
    kind: member.orgKind,
    role: member.role,
  };
  const advisor = member.role === "advisor";
  const nav = {
    overview: { href: base, label: t("overview"), icon: House, exact: true },
    exceptions: { href: `${base}/exceptions`, label: t("exceptions"), icon: Inbox, exact: false },
    statements: { href: `${base}/statements`, label: t("statements"), icon: FileSpreadsheet, exact: false },
    book: { href: `${base}/book`, label: t("book"), icon: BookOpen, exact: false },
    clients: { href: `${base}/clients`, label: t("clients"), icon: Users, exact: false },
    deadlines: { href: `${base}/deadlines`, label: t("deadlines"), icon: CalendarClock, exact: false },
    money: advisor
      ? { href: `${base}/payouts`, label: t("payouts"), icon: Wallet, exact: false }
      : { href: `${base}/periods`, label: t("periods"), icon: Wallet, exact: false },
    settings: { href: `${base}/settings`, label: t("settings"), icon: Settings2, exact: false },
  };
  // Statements are the managers' screen (04-screens §3); advisors do not see the destination.
  const items = [nav.overview, nav.exceptions, ...(advisor ? [] : [nav.statements]), nav.book, nav.clients, nav.deadlines, nav.money, nav.settings];
  // Phone tab bar (03 §25.3): four role items; managers get *Více* for the rest,
  // advisors reach the rest through the user menu in the top bar.
  const tabs = advisor
    ? [nav.overview, nav.deadlines, { ...nav.money, label: t("payouts") }, nav.book]
    : [nav.exceptions, nav.book, nav.deadlines, { ...nav.money, label: t("payouts") }];
  const rest = (advisor ? [nav.exceptions, nav.clients, nav.settings] : [nav.overview, nav.statements, nav.clients, nav.settings]).map((item) => ({
    href: item.href,
    label: item.label,
    exact: item.exact,
    icon: <item.icon size={20} {...ICON} />,
  }));
  const userMenu = (compact: boolean, links: MenuLink[] = []) => (
    <UserMenu
      name={shell.profile.displayName}
      email={shell.profile.email}
      signOut={signOut}
      setLocale={setLocale}
      setTheme={setTheme}
      theme={theme}
      compact={compact}
      links={links}
    />
  );

  return (
    <div className="flex min-h-dvh">
      {/* Desktop sidebar */}
      <aside className="sticky top-0 hidden h-dvh w-sidebar shrink-0 flex-col gap-2 border-r border-line bg-sunken p-2 xl:flex">
        <OrgSwitcher current={current} organizations={shell.organizations} />
        <nav aria-label={t("nav")} className="flex flex-1 flex-col gap-0.5 border-t border-line pt-2">
          {items.map((item) => (
            <NavLink key={item.href} href={item.href} label={item.label} exact={item.exact} variant="sidebar" icon={<item.icon size={20} {...ICON} />} />
          ))}
        </nav>
        <div className="border-t border-line pt-2">{userMenu(false)}</div>
      </aside>

      {/* Tablet rail */}
      <aside className="sticky top-0 hidden h-dvh w-14 shrink-0 flex-col items-center gap-2 border-r border-line bg-sunken py-2 md:flex xl:hidden">
        <nav aria-label={t("nav")} className="flex flex-1 flex-col items-center gap-1">
          {items.map((item) => (
            <NavLink key={item.href} href={item.href} label={item.label} exact={item.exact} variant="rail" icon={<item.icon size={20} {...ICON} />} />
          ))}
        </nav>
        {userMenu(true)}
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top bar: phones and tablets (the desktop sidebar carries the switcher) */}
        <header className="sticky top-0 z-(--k-z-nav) flex h-(--k-topbar) items-center gap-2 border-b border-line bg-canvas px-2 pt-[env(safe-area-inset-top)] xl:hidden">
          <div className="min-w-0 flex-1">
            <OrgSwitcher current={current} organizations={shell.organizations} compact />
          </div>
          <div className="md:hidden">{userMenu(true, advisor ? rest : [])}</div>
        </header>
        {member.orgKind === "demo" ? (
          <Banner tone="info" icon={<Info size={16} {...ICON} />}>
            {t("demoBanner")}
          </Banner>
        ) : null}
        <OfflineBanner message={tc("offline")} />
        <main id="main" className="flex-1 px-4 pt-6 pb-24 md:px-5 md:pb-12 xl:px-6">
          {children}
        </main>
      </div>

      {/* Phone tab bar */}
      <nav
        aria-label={t("nav")}
        className={`fixed inset-x-0 bottom-0 z-(--k-z-nav) grid h-(--k-tabbar) items-stretch border-t border-line bg-raised pb-[env(safe-area-inset-bottom)] md:hidden ${advisor ? "grid-cols-4" : "grid-cols-5"}`}
      >
        {tabs.map((item) => (
          <NavLink key={item.href} href={item.href} label={item.label} exact={item.exact} variant="tabbar" icon={<item.icon size={20} {...ICON} />} />
        ))}
        {advisor ? null : <MoreSheet links={rest} signOut={signOut} setLocale={setLocale} setTheme={setTheme} theme={theme} />}
      </nav>
    </div>
  );
}
