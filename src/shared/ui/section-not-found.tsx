"use client";

import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";

import { buttonClasses, ICON } from "./styles";

/**
 * A missing object inside the app shell (04 §12, M9 review m15): the
 * object's own sentence and the way back to its list, with the navigation
 * still there. Not-found boundaries get no params, so the link reads the
 * organisation from the URL.
 */
export function SectionNotFound({ title, body, section, backLabel }: { title: string; body: string; section: string; backLabel: string }) {
  const params = useParams<{ orgId?: string }>();
  const href = params.orgId === undefined ? "/app" : `/app/${params.orgId}${section === "" ? "" : `/${section}`}`;
  return (
    <section className="flex max-w-prose flex-col items-start gap-3">
      <h1 className="text-xl font-semibold">{title}</h1>
      <p className="text-md text-fg-muted">{body}</p>
      <Link href={href} className={buttonClasses("secondary")}>
        <ChevronLeft size={16} {...ICON} />
        {backLabel}
      </Link>
    </section>
  );
}
