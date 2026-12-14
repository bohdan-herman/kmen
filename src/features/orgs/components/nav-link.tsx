"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

interface NavLinkProps {
  href: string;
  label: string;
  icon: ReactNode;
  /** Overview is active only on its own path; sections also on their sub-pages. */
  exact?: boolean;
  variant: "sidebar" | "rail" | "tabbar" | "sheet";
  /** Called on click (the "Více" sheet closes itself). */
  onNavigate?: () => void;
}

/** Whether `pathname` is inside the destination `href`. */
export function isActivePath(pathname: string, href: string, exact: boolean): boolean {
  return exact ? pathname === href : pathname === href || pathname.startsWith(`${href}/`);
}

const VARIANTS = {
  sidebar:
    "flex h-(--k-control-md) shrink-0 items-center gap-2 rounded-md px-2 text-base text-fg-muted hover:bg-hover hover:text-fg " +
    "aria-[current=page]:bg-selected aria-[current=page]:font-medium aria-[current=page]:text-accent-text",
  rail:
    "flex size-(--k-control-md) items-center justify-center rounded-md text-fg-muted hover:bg-hover hover:text-fg " +
    "aria-[current=page]:bg-selected aria-[current=page]:text-accent-text",
  tabbar:
    "flex min-h-11 min-w-0 flex-col items-center justify-center gap-0.5 px-0.5 text-xs text-fg-muted " +
    "aria-[current=page]:text-accent-text",
  sheet:
    "flex min-h-12 items-center gap-3 rounded-md px-3 text-md text-fg hover:bg-hover " +
    "aria-[current=page]:bg-selected aria-[current=page]:font-medium aria-[current=page]:text-accent-text",
} as const;

/** Navigation item (03 §25) with `aria-current` for the active screen. */
export function NavLink({ href, label, icon, exact = false, variant, onNavigate }: NavLinkProps) {
  const pathname = usePathname();
  const active = isActivePath(pathname, href, exact);
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      aria-label={variant === "rail" ? label : undefined}
      title={variant === "rail" ? label : undefined}
      className={VARIANTS[variant]}
      onClick={onNavigate}
    >
      {icon}
      {variant === "rail" ? null : <span className={variant === "tabbar" ? "max-w-full truncate" : undefined}>{label}</span>}
    </Link>
  );
}
