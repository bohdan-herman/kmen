"use client";

import { type InputHTMLAttributes, type Ref, useState } from "react";

import { CircleAlertIcon, EyeIcon, EyeOffIcon } from "@/shared/ui/inline-icons";
import { buttonClasses, DESCRIPTION_CLASSES, FIELD_ERROR_CLASSES, INPUT_CLASSES, LABEL_CLASSES } from "@/shared/ui/styles";

interface FieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "id" | "className"> {
  id: string;
  label: string;
  description?: string | undefined;
  /** Shown under the field and announced; the input is marked invalid. */
  error?: string | undefined;
  ref?: Ref<HTMLInputElement>;
}

function describedBy(id: string, description: string | undefined, error: string | undefined): string | undefined {
  const ids = [description === undefined ? null : `${id}-description`, error === undefined ? null : `${id}-error`];
  const joined = ids.filter((value) => value !== null).join(" ");
  return joined === "" ? undefined : joined;
}

function FieldText({ id, description, error }: { id: string; description?: string | undefined; error?: string | undefined }) {
  return (
    <>
      {description === undefined ? null : (
        <p id={`${id}-description`} className={DESCRIPTION_CLASSES}>
          {description}
        </p>
      )}
      {error === undefined ? null : (
        <p id={`${id}-error`} className={FIELD_ERROR_CLASSES}>
          <CircleAlertIcon size={12} className="mt-0.75 shrink-0" />
          <span>{error}</span>
        </p>
      )}
    </>
  );
}

/** A labelled native text field (03 §2) for the auth pages. */
export function TextField({ id, label, description, error, ref, ...input }: FieldProps) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className={LABEL_CLASSES}>
        {label}
      </label>
      <input
        ref={ref}
        id={id}
        className={INPUT_CLASSES}
        aria-invalid={error === undefined ? undefined : true}
        aria-describedby={describedBy(id, description, error)}
        {...input}
      />
      <FieldText id={id} description={description} error={error} />
    </div>
  );
}

interface PasswordFieldProps extends FieldProps {
  showLabel: string;
  hideLabel: string;
}

/** Password field with a show/hide toggle; paste and password managers work (WCAG 3.3.8). */
export function PasswordField({ id, label, description, error, showLabel, hideLabel, ref, ...input }: PasswordFieldProps) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className={LABEL_CLASSES}>
        {label}
      </label>
      <div className="relative">
        <input
          ref={ref}
          id={id}
          type={visible ? "text" : "password"}
          className={`${INPUT_CLASSES} pr-12 md:pr-10`}
          aria-invalid={error === undefined ? undefined : true}
          aria-describedby={describedBy(id, description, error)}
          {...input}
        />
        <button
          type="button"
          onClick={() => setVisible((shown) => !shown)}
          aria-label={visible ? hideLabel : showLabel}
          aria-pressed={visible}
          className={`${buttonClasses("ghost", "icon-md")} absolute top-1/2 right-0 -translate-y-1/2`}
        >
          {visible ? <EyeOffIcon size={16} className="shrink-0" /> : <EyeIcon size={16} className="shrink-0" />}
        </button>
      </div>
      <FieldText id={id} description={description} error={error} />
    </div>
  );
}

/** A form-level message above the fields (04-screens §1): wrong credentials, rate limits, outages. */
export function FormMessage({ children, detail }: { children: string; detail?: string | undefined }) {
  return (
    <div role="alert" className="flex items-start gap-2 rounded-md bg-danger-subtle px-3 py-2 text-sm text-fg">
      <CircleAlertIcon size={16} className="mt-px shrink-0 text-danger-text" />
      <p>
        {children}
        {detail === undefined ? null : <span className="mt-1 block text-xs text-fg-subtle">{detail}</span>}
      </p>
    </div>
  );
}
