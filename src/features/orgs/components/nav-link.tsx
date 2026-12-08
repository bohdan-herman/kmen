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
  variant: "sidebar" | "rail" | "tabbar";
}

const VARIANTS = {
  sidebar:
    "flex h-(--k-control-md) shrink-0 items-center gap-2 rounded-md px-2 text-base text-fg-muted hover:bg-hover hover:text-fg " +
    "aria-[current=page]:bg-selected aria-[current=page]:font-medium aria-[current=page]:text-accent-text",
  rail:
    "flex size-(--k-control-md) items-center justify-center rounded-md text-fg-muted hover:bg-hover hover:text-fg " +
    "aria-[current=page]:bg-selected aria-[current=page]:text-accent-text",
  tabbar:
    "flex min-h-11 min-w-16 flex-1 flex-col items-center justify-center gap-0.5 text-xs text-fg-muted " +
    "aria-[current=page]:text-accent-text",
} as const;

/** Navigation item (03 §25) with `aria-current` for the active screen. */
export function NavLink({ href, label, icon, exact = false, variant }: NavLinkProps) {
  const pathname = usePathname();
  const active = exact ? pathname === href : pathname === href || pathname.startsWith(`${href}/`);
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      aria-label={variant === "rail" ? label : undefined}
      title={variant === "rail" ? label : undefined}
      className={VARIANTS[variant]}
    >
      {icon}
      {variant === "rail" ? null : <span>{label}</span>}
    </Link>
  );
}
