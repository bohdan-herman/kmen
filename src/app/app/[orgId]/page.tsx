import { Building2, FileSpreadsheet, UserPlus } from "lucide-react";
import Link from "next/link";
import { getTranslations } from "next-intl/server";

import { requireMembership } from "@/server/auth/context";
import { buttonClasses, ICON } from "@/shared/ui/styles";

export async function generateMetadata() {
  const t = await getTranslations("Overview");
  return { title: `${t("title")} · Kmen` };
}

/**
 * Overview, first run (US-01, 04-screens §2): the brokerage is empty. The
 * sample brokerage (M7) and insurer settings (M5) are not built yet, so their
 * actions are shown disabled with the reason next to them.
 */
export default async function OverviewPage({ params }: PageProps<"/app/[orgId]">) {
  const { orgId } = await params;
  const member = await requireMembership(orgId, `/app/${orgId}`);
  const t = await getTranslations("Overview");

  if (member.role === "advisor") {
    return (
      <section className="flex max-w-prose flex-col gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-xl font-semibold">{t("advisorWelcome")}</h1>
          <p className="text-sm text-fg-muted">{member.orgName}</p>
        </div>
        <p className="text-md text-fg-muted">{t("advisorBody")}</p>
      </section>
    );
  }

  return (
    <section aria-labelledby="welcome" className="flex max-w-prose flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 id="welcome" className="text-xl font-semibold">
          {t("welcome")}
        </h1>
        <p className="text-sm text-fg-muted">{member.orgName}</p>
      </div>
      <div className="flex flex-col gap-2">
        <h2 className="text-md font-semibold">{t("steps")}</h2>
        <ol className="flex list-inside list-decimal flex-col gap-1 text-md text-fg">
          <li>{t("step1")}</li>
          <li>{t("step2")}</li>
          <li>{t("step3")}</li>
        </ol>
      </div>
      {/* Interim until M5/M7 (04 §2): the two actions cannot run yet, so the reason
          sits right under them, the sandbox sentence waits, and inviting colleagues
          is the action that works. */}
      <div className="flex flex-col gap-2">
        <div className="flex flex-col gap-2 md:flex-row md:flex-wrap">
          <button type="button" disabled aria-describedby="overview-coming" className={buttonClasses("primary", "md")}>
            <FileSpreadsheet size={16} {...ICON} className="shrink-0" />
            {t("loadSample")}
          </button>
          <button type="button" disabled aria-describedby="overview-coming" className={buttonClasses("secondary", "md")}>
            <Building2 size={16} {...ICON} className="shrink-0" />
            {t("addInsurer")}
          </button>
          {member.role === "owner" ? (
            <Link href={`/app/${orgId}/settings/members`} className={buttonClasses("secondary", "md")}>
              <UserPlus size={16} {...ICON} className="shrink-0" />
              {t("inviteLink")}
            </Link>
          ) : null}
        </div>
        <p id="overview-coming" className="text-sm text-fg-muted">
          {t("comingSoon")}
        </p>
      </div>
    </section>
  );
}
