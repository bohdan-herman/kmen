"use client";

import Link from "next/link";
import { useParams } from "next/navigation";

/**
 * *Nová smlouva* for the book's skeleton: a `loading.tsx` receives no
 * `params` (reading them threw on every navigation, M9 review m20), so the
 * organisation comes from the URL on the client.
 */
export function NewPolicyLink({ label, className }: { label: string; className: string }) {
  const { orgId } = useParams<{ orgId: string }>();
  return (
    <Link href={`/app/${orgId}/book/new`} className={className}>
      {label}
    </Link>
  );
}
