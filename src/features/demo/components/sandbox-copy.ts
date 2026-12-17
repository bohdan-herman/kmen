import { getTranslations } from "next-intl/server";

import type { SandboxFormCopy } from "./sandbox-form";

/** The sandbox button's copy, built on the server for every first-run state that offers it (04 §2, §3, §7). */
export async function getSandboxCopy(load?: string): Promise<SandboxFormCopy> {
  const t = await getTranslations("Overview");
  return {
    load: load ?? t("loadSample"),
    loading: t("loadingSample"),
    note: t("sandboxNote"),
    errors: { SANDBOX_CAP: t("sandboxCap"), SANDBOX_EXISTS: t("sandboxExists"), SANDBOX_DAILY: t("sandboxDaily"), RATE_LIMITED: t("sandboxRateLimited"), DEMO_LOCKED: t("sandboxDemoLocked"), FAILED: t("sandboxFailed") },
  };
}
