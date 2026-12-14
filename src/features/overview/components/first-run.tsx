import { Building2, UserPlus } from "lucide-react";
import Link from "next/link";
import { getTranslations } from "next-intl/server";

import { DemoSignInForm } from "@/features/demo/components/demo-panel";
import { SandboxForm } from "@/features/demo/components/sandbox-form";
import { buttonClasses, ICON } from "@/shared/ui/styles";

/**
 * Overview, first run (US-01, US-04, 04-screens §2): the brokerage has no
 * insurers yet. The primary action loads the sample brokerage into a sandbox
 * of its own; adding an insurer starts the real setup.
 */
export async function FirstRun({ orgId, orgName, isOwner, demoEnabled }: { orgId: string; orgName: string; isOwner: boolean; demoEnabled: boolean }) {
  const t = await getTranslations("Overview");
  return (
    <section aria-labelledby="welcome" className="flex max-w-prose flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 id="welcome" className="text-xl font-semibold">
          {t("welcome")}
        </h1>
        <p className="text-sm text-fg-muted">{orgName}</p>
      </div>
      <div className="flex flex-col gap-2">
        <h2 className="text-md font-semibold">{t("steps")}</h2>
        <ol className="flex list-inside list-decimal flex-col gap-1 text-md text-fg">
          <li>{t("step1")}</li>
          <li>{t("step2")}</li>
          <li>{t("step3")}</li>
        </ol>
      </div>
      <SandboxForm
        copy={{
          load: t("loadSample"),
          loading: t("loadingSample"),
          note: t("sandboxNote"),
          errors: { SANDBOX_CAP: t("sandboxCap"), SANDBOX_EXISTS: t("sandboxExists"), RATE_LIMITED: t("sandboxRateLimited"), DEMO_LOCKED: t("sandboxDemoLocked"), FAILED: t("sandboxFailed") },
        }}
        capAction={demoEnabled ? <DemoSignInForm account="manager" label={t("openSharedDemo")} /> : null}
      >
        <Link href={`/app/${orgId}/settings/insurers?new=1`} className={buttonClasses("secondary", "md")}>
          <Building2 size={16} {...ICON} className="shrink-0" />
          {t("addInsurer")}
        </Link>
        {isOwner ? (
          <Link href={`/app/${orgId}/settings/members`} className={buttonClasses("secondary", "md")}>
            <UserPlus size={16} {...ICON} className="shrink-0" />
            {t("inviteLink")}
          </Link>
        ) : null}
      </SandboxForm>
    </section>
  );
}
