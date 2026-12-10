import { getTranslations } from "next-intl/server";

import { DEMO_ACCOUNT_KINDS, type DemoAccountKind } from "@/shared/demo-accounts";
import { buttonClasses } from "@/shared/ui/styles";

import type { DemoSignInProblem } from "../schemas";

const LABELS: Record<DemoAccountKind, { who: "demoManager" | "demoAdvisor"; enter: "enterAsManager" | "enterAsAdvisor" }> = {
  manager: { who: "demoManager", enter: "enterAsManager" },
  advisor: { who: "demoAdvisor", enter: "enterAsAdvisor" },
};

/**
 * "Vyzkoušejte ukázku" beside the sign-in form (04-screens §1, US-03). Each
 * button is a plain form posting to `/api/demo/sign-in`, so it works without
 * JavaScript and adds none to the entry page (ADR 0016); the password stays
 * on the server. `problem` is the reason the last attempt came back.
 */
export async function DemoPanel({ problem }: { problem: DemoSignInProblem | null }) {
  const t = await getTranslations("Auth");
  return (
    <section aria-labelledby="demo-title" className="flex flex-col gap-4 rounded-lg bg-sunken p-6">
      <h2 id="demo-title" className="text-lg font-semibold">
        {t("demoTitle")}
      </h2>
      {problem === null ? null : (
        <p role="alert" className="text-sm text-danger-text">
          {problem === "rate_limited" ? t("demoRateLimited") : t("demoUnavailable")}
        </p>
      )}
      <ul className="flex flex-col gap-4">
        {DEMO_ACCOUNT_KINDS.map((kind) => (
          <li key={kind} className="flex flex-col gap-2">
            <p className="text-base text-fg">{t(LABELS[kind].who)}</p>
            <DemoSignInForm account={kind} label={t(LABELS[kind].enter)} />
          </li>
        ))}
      </ul>
      <p className="text-sm text-fg-muted">{t("demoNote")}</p>
    </section>
  );
}

/** One demo account's sign-in: a plain form, so it needs no JavaScript. */
export function DemoSignInForm({ account, label }: { account: DemoAccountKind; label: string }) {
  return (
    <form method="post" action="/api/demo/sign-in">
      <input type="hidden" name="account" value={account} />
      <button type="submit" className={`${buttonClasses("secondary")} w-full lg:w-auto`}>
        {label}
      </button>
    </form>
  );
}
