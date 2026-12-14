import { getTranslations } from "next-intl/server";

import { DEMO_ACCOUNT_KINDS, type DemoAccountKind } from "@/shared/demo-accounts";

import type { DemoSignInProblem } from "../schemas";
import { DemoSignInForm, type DemoTurnstile } from "./demo-sign-in-form";

const LABELS: Record<DemoAccountKind, { who: "demoManager" | "demoAdvisor"; enter: "enterAsManager" | "enterAsAdvisor" }> = {
  manager: { who: "demoManager", enter: "enterAsManager" },
  advisor: { who: "demoAdvisor", enter: "enterAsAdvisor" },
};

/**
 * "Vyzkoušejte ukázku" beside the sign-in form (04-screens §1, US-03). Each
 * button is a plain form posting to `/api/demo/sign-in` with a Turnstile
 * token (SEC-01); the password stays on the server. `problem` is the reason
 * the last attempt came back.
 */
export async function DemoPanel({ problem, turnstile }: { problem: DemoSignInProblem | null; turnstile: DemoTurnstile }) {
  const t = await getTranslations("Auth");
  return (
    <section aria-labelledby="demo-title" className="flex flex-col gap-4 rounded-lg bg-sunken p-6">
      <h2 id="demo-title" className="text-lg font-semibold">
        {t("demoTitle")}
      </h2>
      {problem === null ? null : (
        <p role="alert" className="text-sm text-danger-text">
          {problem === "rate_limited" ? t("demoRateLimited") : problem === "turnstile" ? t("demoTurnstile") : t("demoUnavailable")}
        </p>
      )}
      <ul className="flex flex-col gap-4">
        {DEMO_ACCOUNT_KINDS.map((kind) => (
          <li key={kind} className="flex flex-col gap-2">
            <p className="text-base text-fg">{t(LABELS[kind].who)}</p>
            <DemoSignInForm account={kind} label={t(LABELS[kind].enter)} turnstile={turnstile} />
          </li>
        ))}
      </ul>
      <p className="text-sm text-fg-muted">{t("demoNote")}</p>
    </section>
  );
}
