"use client";

import { FileSpreadsheet } from "lucide-react";
import { type ReactNode, useActionState } from "react";

import { buttonClasses, ICON } from "@/shared/ui/styles";

import { createSandboxAction, type SandboxFormState } from "../server/actions";

export interface SandboxFormCopy {
  load: string;
  loading: string;
  note: string;
  errors: Record<Exclude<SandboxFormState["error"], null>, string>;
}

const INITIAL: SandboxFormState = { error: null };

interface SandboxFormProps {
  copy: SandboxFormCopy;
  /** Actions after the button (add insurer, invite). */
  children?: ReactNode;
  /** An action before it, when the sandbox is the secondary choice (the book's *Nová smlouva*). */
  lead?: ReactNode;
  tone?: "primary" | "secondary";
  /** Shown when the cap is reached: the way into the shared demo. */
  capAction?: ReactNode;
}

/**
 * [Načíst ukázkovou kancelář] (04-screens §2, US-04): creates the sandbox and
 * opens it; the cap and other refusals stay on this page with their
 * sentence. Every first-run state that offers the sample uses this form
 * (M9 review M14).
 */
export function SandboxForm({ copy, children, lead, tone = "primary", capAction = null }: SandboxFormProps) {
  const [state, action, pending] = useActionState(createSandboxAction, INITIAL);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-col gap-2 md:flex-row md:flex-wrap">
        {lead}
        <form action={action}>
          <button type="submit" aria-busy={pending} disabled={pending} className={`${buttonClasses(tone, "md")} w-full md:w-auto`}>
            <FileSpreadsheet size={16} {...ICON} className="shrink-0" />
            {pending ? copy.loading : copy.load}
          </button>
        </form>
        {children}
      </div>
      {state.error === null ? (
        <p className="text-sm text-fg-muted">{copy.note}</p>
      ) : (
        <div role="alert" className="flex flex-col items-start gap-2">
          <p className="text-sm text-danger-text">{copy.errors[state.error]}</p>
          {state.error === "SANDBOX_CAP" || state.error === "SANDBOX_DAILY" ? capAction : null}
        </div>
      )}
    </div>
  );
}
