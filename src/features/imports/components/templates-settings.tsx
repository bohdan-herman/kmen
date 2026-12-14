"use client";

import { Check } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState, useTransition } from "react";

import type { Result } from "@/server/errors";
import { formatCount, formatDate } from "@/shared/format";
import { AppDialog } from "@/shared/ui/dialog";
import { buttonClasses, ICON } from "@/shared/ui/styles";
import { useOnline } from "@/shared/ui/use-online";

import type { InsurerTemplatesDto, TemplateVersionDto } from "../server/templates";

type DeleteAction = (input: { orgId: string; templateId: string }) => Promise<Result<null>>;

const HEAD = "border-b border-line bg-sunken px-2 font-medium";
const CELL = "border-b border-line px-2";

/**
 * Settings › Šablony (04-screens §11): every insurer's mapping templates with
 * version and last use; a version no import used can be deleted after a
 * confirmation. Used versions say how many imports read with them.
 */
export function TemplatesSettings({ orgId, insurers, remove }: { orgId: string; insurers: InsurerTemplatesDto[]; remove: DeleteAction }) {
  const t = useTranslations("Templates");
  const tc = useTranslations("Common");
  const locale = useLocale();
  const online = useOnline();
  const [confirming, setConfirming] = useState<TemplateVersionDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState("");
  const [pending, startTransition] = useTransition();

  const confirm = (template: TemplateVersionDto) => {
    setError(null);
    startTransition(async () => {
      const result = await remove({ orgId, templateId: template.templateId });
      if (result.ok) {
        setConfirming(null);
        setSaved(t("deleted"));
      } else {
        setError(result.code === "CONFLICT" ? t("inUse") : t("failed"));
      }
    });
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex max-w-prose flex-col gap-1">
        <h1 className="text-xl font-semibold">{t("title")}</h1>
        <p className="text-sm text-fg-muted">{t("lead")}</p>
      </div>
      <p role="status" className={saved === "" ? "sr-only" : "flex items-center gap-1.5 text-sm text-success-text"}>
        {saved === "" ? null : <Check size={16} {...ICON} />}
        {saved}
      </p>
      {insurers.length === 0 ? (
        <p className="max-w-prose text-base text-fg-muted">{t("empty")}</p>
      ) : (
        insurers.map((insurer) => (
          <section key={insurer.insurerId} aria-labelledby={`templates-${insurer.insurerId}`} className="flex flex-col gap-2">
            <h2 id={`templates-${insurer.insurerId}`} className="text-md font-semibold">
              <span className="font-mono">{insurer.shortCode}</span> · {insurer.name}
              {insurer.active ? null : <span className="ml-2 text-sm font-normal text-fg-muted">{t("inactive")}</span>}
            </h2>
            <div className="min-w-0 overflow-x-auto">
              <table className="w-full border-separate border-spacing-0 text-base">
                <thead>
                  <tr className="h-(--k-row-compact) text-xs text-fg-subtle">
                    <th scope="col" className={`${HEAD} text-left`}>
                      {t("columns.name")}
                    </th>
                    <th scope="col" className={`${HEAD} text-right`}>
                      {t("columns.version")}
                    </th>
                    <th scope="col" className={`${HEAD} hidden text-left md:table-cell`}>
                      {t("columns.created")}
                    </th>
                    <th scope="col" className={`${HEAD} text-left`}>
                      {t("columns.lastUsed")}
                    </th>
                    <th scope="col" className={`${HEAD} text-right`}>
                      {t("columns.imports")}
                    </th>
                    <th scope="col" className={HEAD}>
                      <span className="sr-only">{t("delete")}</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {insurer.templates.map((template) => (
                    <tr key={template.templateId} className="h-(--k-row-comfortable)">
                      <td className={CELL}>{template.name}</td>
                      <td className={`${CELL} text-right tabular-nums`}>{formatCount(template.version, locale)}</td>
                      <td className={`${CELL} hidden tabular-nums md:table-cell`}>{formatDate(new Date(template.createdAt), locale)}</td>
                      <td className={`${CELL} tabular-nums`}>{template.lastUsedAt === null ? t("never") : formatDate(new Date(template.lastUsedAt), locale)}</td>
                      <td className={`${CELL} text-right tabular-nums`}>{formatCount(template.importCount, locale)}</td>
                      <td className={`${CELL} text-right`}>
                        {template.importCount === 0 ? (
                          <button
                            type="button"
                            disabled={!online}
                            aria-label={t("deleteLabel", { name: template.name, version: template.version })}
                            className={buttonClasses("ghost", "sm")}
                            onClick={() => {
                              setError(null);
                              setConfirming(template);
                            }}
                          >
                            {t("delete")}
                          </button>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        ))
      )}
      <AppDialog title={t("deleteTitle")} closeLabel={tc("close")} isOpen={confirming !== null} onOpenChange={(open) => (open ? undefined : setConfirming(null))} size="sm" role="alertdialog">
        <div className="flex flex-col gap-4">
          <p className="text-base text-fg-muted">{t("deleteBody", { name: confirming?.name ?? "", version: confirming?.version ?? 0 })}</p>
          {error === null ? null : (
            <p role="alert" className="text-sm text-danger-text">
              {error}
            </p>
          )}
          <div className="flex flex-col-reverse gap-2 md:flex-row md:justify-end">
            <button type="button" className={buttonClasses("ghost", "md")} onClick={() => setConfirming(null)}>
              {tc("cancel")}
            </button>
            <button
              type="button"
              className={buttonClasses("danger", "md")}
              aria-busy={pending}
              disabled={!online}
              onClick={() => {
                if (!pending && confirming !== null) {
                  confirm(confirming);
                }
              }}
            >
              {t("delete")}
            </button>
          </div>
        </div>
      </AppDialog>
    </div>
  );
}
