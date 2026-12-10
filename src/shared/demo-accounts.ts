/**
 * The shared demo's two accounts (US-03, docs/04 §3). Their password comes
 * from `DEMO_ACCOUNT_PASSWORD` (a Worker secret, `.dev.vars` locally) and is
 * never committed. The addresses use the reserved `example.com` domain;
 * sign-up refuses them so nobody can claim them before the nightly reset.
 */

export const DEMO_ACCOUNT_KINDS = ["manager", "advisor"] as const;
export type DemoAccountKind = (typeof DEMO_ACCOUNT_KINDS)[number];

export const DEMO_ACCOUNTS: Readonly<Record<DemoAccountKind, { email: string; name: string }>> = {
  manager: { email: "petra@example.com", name: "Petra Dvořáková" },
  advisor: { email: "tomas@example.com", name: "Tomáš Krejčí" },
};

export const DEMO_ORG_NAME = "Javor & Partneři s.r.o.";

export function isDemoEmail(email: string): boolean {
  const normalised = email.trim().toLowerCase();
  return DEMO_ACCOUNT_KINDS.some((kind) => DEMO_ACCOUNTS[kind].email === normalised);
}
