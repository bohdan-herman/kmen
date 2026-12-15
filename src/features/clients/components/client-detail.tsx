"use client";

import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { Button } from "react-aria-components";

import { dateOf } from "@/shared/calendar-day";
import { formatDate, formatMoneyMinor } from "@/shared/format";
import { buttonClasses, ICON } from "@/shared/ui/styles";

import type { ClientDetailDto } from "../server/clients";
import { ClientFormDialog } from "./client-form";
import { useClientStatus } from "./client-status";

/** One client with contact facts and all their policies (04-screens §8). */
export function ClientDetail({ orgId, client, advisors, productLabels }: { orgId: string; client: ClientDetailDto; advisors: { id: string; name: string }[]; productLabels: Record<string, string> }) {
  const t = useTranslations("Clients");
  const locale = useLocale();
  const [editing, setEditing] = useState(false);
  const [status, showStatus] = useClientStatus();
  const day = (value: string | null) => (value === null ? "—" : formatDate(dateOf(value), locale));
  return (
    <div className="flex max-w-form flex-col gap-6">
      <Link href={`/app/${orgId}/clients`} className={`${buttonClasses("ghost", "sm")} self-start`}>
        <ChevronLeft size={16} {...ICON} />
        {t("detail.back")}
      </Link>
      <header className="flex flex-col gap-1">
        <h1 className="text-xl font-semibold break-words">{client.name}</h1>
        <p className="text-sm text-fg-muted">
          {t(`kinds.${client.kind}`)}
          {client.ico === null ? null : <span className="font-mono"> · {client.ico}</span>} · {client.advisorName}
        </p>
        {client.canEdit ? (
          <div className="pt-2">
            <Button onPress={() => setEditing(true)} className={buttonClasses("secondary", "sm")}>
              {t("detail.edit")}
            </Button>
          </div>
        ) : null}
        {status}
      </header>
      {client.email === null && client.phone === null ? null : (
        <section className="flex flex-col gap-1">
          <h2 className="text-md font-semibold">{t("detail.contact")}</h2>
          {client.email === null ? null : <p className="text-base break-all">{client.email}</p>}
          {client.phone === null ? null : <p className="text-base tabular-nums">{client.phone}</p>}
        </section>
      )}
      <section className="flex flex-col gap-2">
        <h2 className="text-md font-semibold">{t("detail.policies")}</h2>
        {client.policies.length === 0 ? (
          <p className="text-sm text-fg-muted">{t("detail.noPolicies")}</p>
        ) : (
          <ul className="flex flex-col gap-1">
            {client.policies.map((policy) => (
              <li key={policy.id}>
                <Link href={`/app/${orgId}/book/${policy.id}`} className={`flex flex-col rounded-md px-2 py-1.5 hover:bg-hover ${policy.status === "ended" ? "text-fg-muted" : ""}`}>
                  <span className="font-mono text-base break-all">{policy.policyNumber}</span>
                  <span className="text-sm text-fg-muted">
                    {policy.insurerCode} {policy.insurerName} · {productLabels[policy.productLine] ?? policy.productLine} ·{" "}
                    <span className="tabular-nums">{formatMoneyMinor(policy.premiumAnnualMinor, locale)}</span>
                    {policy.noticeDeadline === null ? null : ` · ${t("columns.nextNotice")} ${day(policy.noticeDeadline)}`}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
      <ClientFormDialog
        orgId={orgId}
        advisors={advisors}
        client={{ id: client.id, version: client.version, kind: client.kind, name: client.name, ico: client.ico, email: client.email, phone: client.phone, advisorId: client.advisorId }}
        isOpen={editing}
        onOpenChange={setEditing}
        onSaved={showStatus}
      />
    </div>
  );
}
