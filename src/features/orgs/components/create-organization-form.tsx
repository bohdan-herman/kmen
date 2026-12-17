"use client";

import { useActionState } from "react";

import { buttonClasses, FIELD_ERROR_CLASSES, INPUT_CLASSES, LABEL_CLASSES } from "@/shared/ui/styles";
import { useOnline } from "@/shared/ui/use-online";

import type { CreateOrganizationFormState } from "../server/actions";

/** Rendered on the server (src/features/orgs/server/copy.ts). */
export interface CreateOrganizationCopy {
  name: string;
  nameInvalid: string;
  failed: string;
  /** The per-user limit of organisations (SEC-01). */
  limit: string;
  submit: string;
  submitting: string;
  offlineReason: string;
}

interface CreateOrganizationFormProps {
  copy: CreateOrganizationCopy;
  action: (state: CreateOrganizationFormState, form: FormData) => Promise<CreateOrganizationFormState>;
  /** Shown when sign-up created the account but not the organisation. */
  initialError: "FAILED" | null;
}

/** "New organisation" (US-01 fallback and the org switcher's last item). Works without JavaScript. */
export function CreateOrganizationForm({ copy, action, initialError }: CreateOrganizationFormProps) {
  const online = useOnline();
  const [state, formAction, pending] = useActionState(action, { error: initialError, name: "" });

  return (
    <form action={formAction} noValidate className="flex flex-col gap-4">
      {state.error === "FAILED" || state.error === "LIMIT" ? (
        <p role="alert" className="rounded-md bg-danger-subtle px-3 py-2 text-sm text-fg">
          {state.error === "LIMIT" ? copy.limit : copy.failed}
        </p>
      ) : null}
      <div className="flex flex-col gap-1">
        <label htmlFor="org-name" className={LABEL_CLASSES}>
          {copy.name}
        </label>
        <input
          id="org-name"
          name="name"
          autoComplete="organization"
          maxLength={120}
          required
          defaultValue={state.name}
          aria-invalid={state.error === "VALIDATION" ? true : undefined}
          aria-describedby={state.error === "VALIDATION" ? "org-name-error" : undefined}
          className={INPUT_CLASSES}
        />
        {state.error === "VALIDATION" ? (
          <p id="org-name-error" className={FIELD_ERROR_CLASSES}>
            {copy.nameInvalid}
          </p>
        ) : null}
      </div>
      <button type="submit" className={`${buttonClasses("primary", "md")} w-full md:w-auto md:self-start`} aria-busy={pending} disabled={!online}>
        {copy.submit}
      </button>
      {online ? null : <p className="text-sm text-fg-muted">{copy.offlineReason}</p>}
      <p role="status" className="sr-only">
        {pending ? copy.submitting : ""}
      </p>
    </form>
  );
}
