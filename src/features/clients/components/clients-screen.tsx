"use client";

import { Search } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { type FormEvent, useState, useTransition } from "react";
import { Button } from "react-aria-components";

import { dateOf } from "@/shared/calendar-day";
import { formatDate, formatMoneyMinor } from "@/shared/format";
import { buttonClasses, ICON, INPUT_CLASSES } from "@/shared/ui/styles";

import { loadClientsPageAction } from "../server/actions";
import type { ClientListDto, ClientRowDto } from "../server/clients";
import { ClientFormDialog } from "./client-form";
import { useClientStatus } from "./client-status";

/**
 * Clients (04-screens §8, US-32): a typo- and diacritics-tolerant search in
 * the URL, a table on wider screens and cards on phones, keyset "load more",
 * the closest names when nothing matched, and *Nový klient* in a dialog.
 */
export function ClientsScreen({
  orgId,
  q,
  initial,
  advisors,
}: {
  orgId: string;
  q: string;
  initial: ClientListDto | null;
  advisors: { id: string; name: string }[];
}) {
  const t = useTranslations("Clients");
  const tc = useTranslations("Common");
  const locale = useLocale();
  const router = useRouter();
  const pathname = usePathname();
  const [pending, startTransition] = useTransition();
  const [query, setQuery] = useState(q);
  const [creating, setCreating] = useState(false);
  const [status, showStatus] = useClientStatus();
  // A new server render (search or refresh after a save) starts the pages over.
  const [pages, setPages] = useState({ source: initial, q, rows: initial?.rows ?? [], cursor: initial?.nextCursor ?? null, state: "idle" as "idle" | "loading" | "error" });
  if (pages.source !== initial) {
    setPages({ source: initial, q, rows: initial?.rows ?? [], cursor: initial?.nextCursor ?? null, state: "idle" });
  }

  const onSearch = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const next = query.trim();
    startTransition(() => router.push(next === "" ? pathname : `${pathname}?q=${encodeURIComponent(next)}`, { scroll: false }));
  };
  const loadMore = () => {
    if (pages.cursor === null) {
      return;
    }
    const cursor = pages.cursor;
    setPages((current) => ({ ...current, state: "loading" }));
    void loadClientsPageAction(orgId, q, cursor).then(
      (result) =>
        setPages((current) =>
          current.q !== q ? current : result.ok ? { ...current, rows: [...current.rows, ...result.value.rows], cursor: result.value.nextCursor, state: "idle" } : { ...current, state: "error" },
        ),
      () => setPages((current) => ({ ...current, state: "error" })),
    );
  };

  const day = (value: string | null) => (value === null ? "—" : formatDate(dateOf(value), locale));
  const href = (row: ClientRowDto) => `/app/${orgId}/clients/${row.id}`;
  const rows = pages.rows;
  const searched = q.length >= 2;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="mr-2 text-xl font-semibold">{t("title")}</h1>
        <form role="search" onSubmit={onSearch} className="relative w-full md:w-72">
          <Search size={16} {...ICON} className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-fg-subtle" />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            aria-label={t("search")}
            aria-describedby="clients-search-note"
            placeholder={t("search")}
            maxLength={100}
            className={`${INPUT_CLASSES} pl-8`}
          />
        </form>
        <Button onPress={() => setCreating(true)} className={`${buttonClasses("primary")} md:ml-auto`}>
          {t("newClient")}
        </Button>
      </div>
      <p id="clients-search-note" className="text-sm text-fg-muted">
        {t("searchNote")}
        {searched && rows.length >= 100 ? ` ${t("searchLimit")}` : null}
      </p>
      {status}

      {initial === null ? (
        <div role="alert" className="flex items-center gap-2 rounded-md bg-danger-subtle p-3 text-sm text-danger-text">
          {t("listError")}
          <button type="button" onClick={() => startTransition(() => router.refresh())} className={buttonClasses("link")}>
            {tc("retry")}
          </button>
        </div>
      ) : rows.length === 0 && !searched ? (
        <div className="flex max-w-prose flex-col gap-3 py-8">
          <p className="text-base text-fg-muted">{t("empty")}</p>
          <Link href={`/app/${orgId}/book/new`} className={`${buttonClasses("primary")} self-start`}>
            {t("newPolicy")}
          </Link>
        </div>
      ) : rows.length === 0 ? (
        <div className="flex max-w-prose flex-col gap-1 py-8">
          <p className="text-md font-semibold">{t("noResults", { q })}</p>
          {initial.nearest.length > 0 ? <p className="text-sm text-fg-muted">{t("nearest", { names: initial.nearest.join(", ") })}</p> : null}
        </div>
      ) : (
        <div className={pending ? "opacity-60" : undefined}>
          <table className="hidden w-full border-separate border-spacing-0 text-base md:table">
            <thead>
              <tr className="h-(--k-row-compact) text-xs text-fg-subtle">
                <th scope="col" className="border-b border-line bg-sunken px-2 text-left font-medium">
                  {t("columns.name")}
                </th>
                <th scope="col" className="hidden border-b border-line bg-sunken px-2 text-left font-medium xl:table-cell">
                  {t("columns.kind")}
                </th>
                <th scope="col" className="hidden border-b border-line bg-sunken px-2 text-left font-medium xl:table-cell">
                  {t("columns.ico")}
                </th>
                <th scope="col" className="border-b border-line bg-sunken px-2 text-left font-medium">
                  {t("columns.advisor")}
                </th>
                <th scope="col" className="hidden border-b border-line bg-sunken px-2 text-right font-medium xl:table-cell">
                  {t("columns.policies")}
                </th>
                <th scope="col" className="border-b border-line bg-sunken px-2 text-right font-medium">
                  {t("columns.premium")}
                </th>
                <th scope="col" className="border-b border-line bg-sunken px-2 text-right font-medium">
                  {t("columns.nextNotice")}
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id} className={`h-(--k-row-compact) hover:bg-hover ${row.activePolicyCount === 0 ? "text-fg-muted" : "text-fg"}`}>
                  <td className="max-w-80 truncate border-b border-line px-2">
                    <Link href={href(row)} className="hover:underline">
                      {row.name}
                    </Link>
                  </td>
                  <td className="hidden border-b border-line px-2 xl:table-cell">{t(`kinds.${row.kind}`)}</td>
                  <td className="hidden border-b border-line px-2 font-mono xl:table-cell">{row.ico ?? "—"}</td>
                  <td className="border-b border-line px-2">{row.advisorName}</td>
                  <td className="hidden border-b border-line px-2 text-right tabular-nums xl:table-cell">{row.policyCount}</td>
                  <td className="border-b border-line px-2 text-right tabular-nums">{formatMoneyMinor(row.premiumMinor, locale)}</td>
                  <td className="border-b border-line px-2 text-right tabular-nums">{day(row.nextNoticeDeadline)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <ul className="flex flex-col gap-2 md:hidden">
            {rows.map((row) => (
              <li key={row.id}>
                <Link href={href(row)} className={`flex flex-col gap-0.5 rounded-md border border-line bg-raised p-3 ${row.activePolicyCount === 0 ? "text-fg-muted" : ""}`}>
                  <span className="text-md font-medium">{row.name}</span>
                  <span className="text-sm text-fg-muted">
                    {t("policyCount", { active: row.activePolicyCount, total: row.policyCount })} · <span className="tabular-nums">{formatMoneyMinor(row.premiumMinor, locale)}</span>
                  </span>
                  {row.nextNoticeDeadline === null ? null : (
                    <span className="text-sm">
                      {t("columns.nextNotice")} {day(row.nextNoticeDeadline)}
                    </span>
                  )}
                </Link>
              </li>
            ))}
          </ul>
          {pages.cursor === null && pages.state !== "error" ? null : (
            <div className="flex items-center gap-2 pt-3">
              <button type="button" onClick={loadMore} disabled={pages.state === "loading"} aria-busy={pages.state === "loading" || undefined} className={buttonClasses("secondary")}>
                {pages.state === "error" ? tc("retry") : t("loadMore")}
              </button>
              {pages.state === "error" ? <span className="text-sm text-danger-text">{t("loadMoreFailed")}</span> : null}
            </div>
          )}
        </div>
      )}

      <ClientFormDialog orgId={orgId} advisors={advisors} isOpen={creating} onOpenChange={setCreating} onSaved={showStatus} />
    </div>
  );
}
