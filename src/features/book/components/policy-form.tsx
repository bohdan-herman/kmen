"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { type Messages, useLocale, useTranslations } from "next-intl";
import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";

import { noticeCitation, noticeRuleCodeFor } from "@/features/legal/citation";
import { LegalCitation, MissingLegalRule } from "@/features/legal/components/legal-citation";
import { dateOf } from "@/shared/calendar-day";
import { formatDate } from "@/shared/format";
import { parseCrownsToMinor } from "@/shared/minor-number";
import { buttonClasses, DESCRIPTION_CLASSES, FIELD_ERROR_CLASSES, INPUT_CLASSES, LABEL_CLASSES } from "@/shared/ui/styles";
import { useHydrated } from "@/shared/ui/use-hydrated";
import { useOnline } from "@/shared/ui/use-online";

import { END_REASONS, numberShape, PAYMENT_FREQUENCIES, PRODUCT_LINES, TERM_KINDS } from "../schemas";
import { createPolicyAction, lookupClientsAction, updatePolicyAction } from "../server/actions";
import type { BookOptionsDto, PolicyDetailDto } from "../server/detail";

type Errors = Record<string, string[]>;

interface PolicyFormProps {
  orgId: string;
  options: BookOptionsDto;
  /** The policy being edited; absent for a new one. */
  policy?: PolicyDetailDto;
  /** The signed-in advisor's own id: their policies can only be theirs. */
  ownAdvisorId: string | null;
  /** A new policy for an unknown statement line: its insurer and number. */
  prefill?: { insurer?: string | undefined; number?: string | undefined } | undefined;
}

const KNOWN_FIELDS = [
  "policyNumber",
  "insurerId",
  "productLine",
  "termKind",
  "startDate",
  "currentPeriodStart",
  "currentPeriodEnd",
  "endDate",
  "status",
  "endReason",
  "premiumAnnualMinor",
  "paymentFrequency",
  "vehicleCount",
  "advisorId",
  "note",
  "client.clientId",
  "client.client.displayName",
  "client.client.ico",
  "client.client.email",
  "client.client.phone",
] as const;

/** Where each server field's error points: the input's id suffix and its label (the summary links, M9 review M13). */
type BookMessages = Messages["Book"];
type LabelKey = `fields.${keyof BookMessages["fields"]}` | `clientFields.${keyof BookMessages["clientFields"]}` | "form.clientSearch";

const FIELD_TARGETS: Record<(typeof KNOWN_FIELDS)[number], { input: string; label: LabelKey }> = {
  policyNumber: { input: "policyNumber", label: "fields.policyNumber" },
  insurerId: { input: "insurerId", label: "fields.insurer" },
  productLine: { input: "productLine", label: "fields.productLine" },
  termKind: { input: "termKind", label: "fields.termKind" },
  startDate: { input: "startDate", label: "fields.startDate" },
  currentPeriodStart: { input: "currentPeriodStart", label: "fields.currentPeriodStart" },
  currentPeriodEnd: { input: "currentPeriodEnd", label: "fields.currentPeriodEnd" },
  endDate: { input: "endDate", label: "fields.endDate" },
  status: { input: "status", label: "fields.status" },
  endReason: { input: "endReason", label: "fields.endReason" },
  premiumAnnualMinor: { input: "premium", label: "fields.premiumAnnual" },
  paymentFrequency: { input: "paymentFrequency", label: "fields.paymentFrequency" },
  vehicleCount: { input: "vehicleCount", label: "fields.vehicleCount" },
  advisorId: { input: "advisorId", label: "fields.advisor" },
  note: { input: "note", label: "fields.note" },
  "client.clientId": { input: "clientSearch", label: "form.clientSearch" },
  "client.client.displayName": { input: "clientName", label: "clientFields.displayName" },
  "client.client.ico": { input: "ico", label: "clientFields.ico" },
  "client.client.email": { input: "email", label: "clientFields.email" },
  "client.client.phone": { input: "phone", label: "clientFields.phone" },
};

/** A select's generic refusal says what to do (04 §7): "Vyberte produkt.", not "Zkontrolujte tuto hodnotu." */
const SELECT_REQUIRED: Partial<Record<string, string>> = { productLine: "product_required", endReason: "end_reason_required" };

/** Motor products are the only ones with more than one vehicle (M9 review M13). */
const VEHICLE_PRODUCTS: readonly string[] = ["motor_liability", "motor_hull"];

const DATE_EXAMPLE = "2024-11-12";

/** The summary lists the fields as links from this many errors on (03 §2). */
const SUMMARY_LINKS_FROM = 4;

function Field({ id, label, error, hint, children }: { id: string; label: string; error: string | null; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className={LABEL_CLASSES}>
        {label}
      </label>
      {children}
      {hint === undefined ? null : <div className={DESCRIPTION_CLASSES}>{hint}</div>}
      {error === null ? null : (
        <p id={`${id}-error`} className={FIELD_ERROR_CLASSES}>
          {error}
        </p>
      )}
    </div>
  );
}

/**
 * Create or edit a policy (US-31, 04-screens §7): sections *Smlouva · Klient ·
 * Pojistné a provize · Poradce*, the insurer's usual number shape as a
 * non-blocking hint, the notice deadline and send-by recomputed live with
 * the rule citation, and every server rule shown on its field.
 */
export function PolicyForm({ orgId, options, policy, ownAdvisorId, prefill }: PolicyFormProps) {
  const t = useTranslations("Book");
  const locale = useLocale();
  const router = useRouter();
  const hydrated = useHydrated();
  const online = useOnline();
  const uid = useId();
  const id = (name: string) => `${uid}-${name}`;

  const prefillInsurer = options.insurers.some((item) => item.id === prefill?.insurer) ? prefill?.insurer : undefined;
  const [insurerId, setInsurerId] = useState(policy?.insurerId ?? prefillInsurer ?? (options.insurers.length === 1 ? (options.insurers[0]?.id ?? "") : ""));
  const [number, setNumber] = useState(policy?.policyNumber ?? prefill?.number ?? "");
  const [termKind, setTermKind] = useState<(typeof TERM_KINDS)[number]>(policy?.termKind ?? "indefinite");
  const [status, setStatus] = useState<"active" | "ended">(policy?.status ?? "active");
  const [periodEnd, setPeriodEnd] = useState(policy?.currentPeriodEnd ?? "");
  const [productLine, setProductLine] = useState<string>(policy?.productLine ?? "");
  const [clientMode, setClientMode] = useState<"existing" | "new">(policy === undefined ? "new" : "existing");
  const [clientKind, setClientKind] = useState<"person" | "company">("person");
  const [client, setClient] = useState<{ id: string; name: string } | null>(policy === undefined ? null : { id: policy.client.id, name: policy.client.name });
  const [clientQuery, setClientQuery] = useState("");
  const [matches, setMatches] = useState<{ id: string; name: string; advisorName: string }[] | null>(null);
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState<ReactNode>(null);
  const [saving, setSaving] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);

  // After a refused save, focus goes to the first field to fix (03 §2, M9 review M13), not to `body`.
  useEffect(() => {
    if (Object.keys(errors).length > 0) {
      formRef.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus();
    }
  }, [errors]);

  useEffect(() => {
    const q = clientQuery.trim();
    if (clientMode !== "existing" || q.length < 2) {
      return undefined;
    }
    const timer = window.setTimeout(() => {
      void lookupClientsAction(orgId, { q }).then((result) => setMatches(result.ok ? result.value : []));
    }, 250);
    return () => window.clearTimeout(timer);
  }, [clientQuery, clientMode, orgId]);

  const errorText = (field: string): string | null => {
    const code = errors[field]?.[0];
    if (code === undefined) {
      return null;
    }
    const specific = code === "invalid" ? SELECT_REQUIRED[field] : undefined;
    const key = `errors.${specific ?? code}` as "errors.invalid";
    return t.has(key) ? t(key) : t("errors.invalid");
  };
  const invalid = (field: string) => (errors[field] === undefined ? undefined : true);
  const describedBy = (field: string) => (errors[field] === undefined ? undefined : `${id(field)}-error`);

  const insurer = options.insurers.find((item) => item.id === insurerId);
  const shapeWarning = insurer?.numberShape != null && number.trim() !== "" && numberShape(number.trim()) !== insurer.numberShape;
  const ruleCode = status === "active" ? noticeRuleCodeFor(termKind) : null;
  const citation = ruleCode === null || periodEnd === "" ? null : noticeCitation(options.noticeRules, ruleCode, periodEnd, options.marginDays);
  const day = (value: string) => formatDate(dateOf(value), locale);
  // Native date inputs follow the browser's locale; the hint shows the app's format (M9 review m24, accepted deviation).
  const dateHint = t("form.dateHint", { example: day(DATE_EXAMPLE) });

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const text = (name: string) => String(data.get(name) ?? "");
    const premium = parseCrownsToMinor(text("premium"));
    if (premium === null) {
      setErrors({ premiumAnnualMinor: ["premium_invalid"] });
      return;
    }
    const input = {
      insurerId: text("insurerId"),
      policyNumber: text("policyNumber"),
      productLine: text("productLine"),
      termKind: text("termKind"),
      paymentFrequency: text("paymentFrequency"),
      startDate: text("startDate"),
      currentPeriodStart: text("currentPeriodStart"),
      currentPeriodEnd: text("currentPeriodEnd"),
      endDate: text("endDate") === "" ? null : text("endDate"),
      status: text("status"),
      endReason: text("endReason") === "" ? null : text("endReason"),
      premiumAnnualMinor: premium,
      vehicleCount: Number(text("vehicleCount") || "1"),
      advisorId: text("advisorId"),
      note: text("note"),
      client:
        clientMode === "existing"
          ? { mode: "existing", clientId: client?.id ?? "" }
          : { mode: "new", client: { kind: clientKind, displayName: text("clientName"), ico: text("ico"), email: text("email"), phone: text("phone") } },
    };
    setSaving(true);
    setFormError(null);
    const result = await (policy === undefined ? createPolicyAction(orgId, input) : updatePolicyAction(orgId, { id: policy.id, version: policy.version, policy: input })).catch(() => null);
    setSaving(false);
    if (result === null) {
      setFormError(t("form.failed"));
      return;
    }
    if (result.ok) {
      router.push(`/app/${orgId}/book/${result.value.id}`);
      return;
    }
    const raw = "fieldErrors" in result ? (result.fieldErrors ?? {}) : {};
    const fieldErrors: Errors = Object.fromEntries(Object.entries(raw).map(([key, codes]) => [key.replace(/^policy\./, ""), codes ?? []]));
    setErrors(fieldErrors);
    if (result.code === "CONFLICT" && fieldErrors.duplicateOf?.[0] !== undefined) {
      setErrors({});
      setFormError(
        <>
          {t("form.duplicate", { number: number.trim(), insurer: insurer?.name ?? "" })}{" "}
          <Link href={`/app/${orgId}/book/${fieldErrors.duplicateOf[0]}`} className={buttonClasses("link")}>
            {t("form.openDuplicate")}
          </Link>
        </>,
      );
    } else if (result.code === "VERSION_CONFLICT") {
      setFormError(t("form.versionConflict"));
    } else if (result.code === "VALIDATION") {
      const fields = Object.keys(fieldErrors);
      const known = KNOWN_FIELDS.filter((field) => fields.includes(field));
      if (known.length < fields.length) {
        setFormError(t("form.failed"));
      } else {
        setFormError(
          <>
            {t("form.errorSummary", { count: fields.length })}
            {known.length < SUMMARY_LINKS_FROM ? null : (
              <ul className="mt-2 flex flex-col gap-1">
                {known.map((field) => (
                  <li key={field}>
                    <a
                      href={`#${id(FIELD_TARGETS[field].input)}`}
                      onClick={(event) => {
                        event.preventDefault();
                        document.getElementById(id(FIELD_TARGETS[field].input))?.focus();
                      }}
                      className="underline underline-offset-2"
                    >
                      {t(FIELD_TARGETS[field].label)}
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </>,
        );
      }
    } else {
      setFormError(t("form.failed"));
    }
  };

  if (options.insurers.length === 0) {
    return <p className="text-base text-fg-muted">{t("form.noInsurers")}</p>;
  }

  const select = (name: string, values: readonly string[], label: (value: string) => string, defaultValue: string, onChange?: (value: string) => void) => (
    <select
      id={id(name)}
      name={name}
      defaultValue={defaultValue}
      required
      aria-invalid={invalid(name)}
      aria-describedby={describedBy(name)}
      onChange={onChange === undefined ? undefined : (event) => onChange(event.target.value)}
      className={INPUT_CLASSES}
    >
      {defaultValue === "" ? (
        <option value="" disabled>
          {t("fields.chooseOption")}
        </option>
      ) : null}
      {values.map((value) => (
        <option key={value} value={value}>
          {label(value)}
        </option>
      ))}
    </select>
  );

  const premiumDefault = policy === undefined ? "" : (policy.premiumAnnualMinor / 100).toFixed(2).replace(".", locale === "cs" ? "," : ".");

  return (
    <form ref={formRef} method="post" noValidate onSubmit={(event) => void onSubmit(event)} className="flex max-w-form flex-col gap-8">
      {formError === null ? null : (
        <div role="alert" className="rounded-md bg-danger-subtle p-3 text-sm text-danger-text">
          {formError}
        </div>
      )}

      <fieldset className="flex flex-col gap-4">
        <legend className="mb-2 text-md font-semibold">{t("form.sections.policy")}</legend>
        <Field id={id("insurerId")} label={t("fields.insurer")} error={errorText("insurerId")}>
          {select(
            "insurerId",
            options.insurers.map((item) => item.id),
            (value) => {
              const item = options.insurers.find((entry) => entry.id === value);
              return item === undefined ? value : `${item.shortCode} ${item.name}`;
            },
            insurerId,
            setInsurerId,
          )}
        </Field>
        <Field
          id={id("policyNumber")}
          label={t("fields.policyNumber")}
          error={errorText("policyNumber")}
          hint={
            shapeWarning && insurer?.numberShape != null ? (
              <span className="text-warning-text">{t("form.numberHint", { insurer: insurer.name, shape: insurer.numberShape, example: insurer.numberExample ?? "" })}</span>
            ) : undefined
          }
        >
          <input
            id={id("policyNumber")}
            name="policyNumber"
            value={number}
            onChange={(event) => setNumber(event.target.value)}
            required
            maxLength={60}
            autoComplete="off"
            spellCheck={false}
            aria-invalid={invalid("policyNumber")}
            aria-describedby={describedBy("policyNumber")}
            className={`${INPUT_CLASSES} font-mono`}
          />
        </Field>
        <Field id={id("productLine")} label={t("fields.productLine")} error={errorText("productLine")}>
          {select("productLine", PRODUCT_LINES, (value) => t(`products.${value as (typeof PRODUCT_LINES)[number]}`), productLine, setProductLine)}
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id={id("termKind")} label={t("fields.termKind")} error={errorText("termKind")}>
            {select("termKind", TERM_KINDS, (value) => t(`termKinds.${value as (typeof TERM_KINDS)[number]}`), termKind, (value) => setTermKind(TERM_KINDS.find((kind) => kind === value) ?? "indefinite"))}
          </Field>
          <Field id={id("startDate")} label={t("fields.startDate")} error={errorText("startDate")} hint={dateHint}>
            <input id={id("startDate")} name="startDate" type="date" required defaultValue={policy?.startDate} aria-invalid={invalid("startDate")} aria-describedby={describedBy("startDate")} className={INPUT_CLASSES} />
          </Field>
          <Field id={id("currentPeriodStart")} label={t("fields.currentPeriodStart")} error={errorText("currentPeriodStart")} hint={dateHint}>
            <input
              id={id("currentPeriodStart")}
              name="currentPeriodStart"
              type="date"
              required
              defaultValue={policy?.currentPeriodStart}
              aria-invalid={invalid("currentPeriodStart")}
              aria-describedby={describedBy("currentPeriodStart")}
              className={INPUT_CLASSES}
            />
          </Field>
          <Field id={id("currentPeriodEnd")} label={t("fields.currentPeriodEnd")} error={errorText("currentPeriodEnd")} hint={dateHint}>
            <input
              id={id("currentPeriodEnd")}
              name="currentPeriodEnd"
              type="date"
              required
              value={periodEnd}
              onChange={(event) => setPeriodEnd(event.target.value)}
              aria-invalid={invalid("currentPeriodEnd")}
              aria-describedby={describedBy("currentPeriodEnd")}
              className={INPUT_CLASSES}
            />
          </Field>
        </div>
        <div aria-live="polite" className="flex flex-col gap-2">
          {ruleCode === null ? (
            <p className="text-sm text-fg-muted">{t("form.noticeNone")}</p>
          ) : citation !== null ? (
            <>
              <p className="text-base font-medium">{t("form.noticePreview", { deadline: day(citation.noticeDeadline), sendBy: day(citation.sendByDate) })}</p>
              <LegalCitation citation={citation} />
            </>
          ) : periodEnd === "" ? null : (
            <MissingLegalRule periodEnd={periodEnd} />
          )}
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id={id("status")} label={t("fields.status")} error={errorText("status")}>
            {select("status", ["active", "ended"], (value) => t(`statuses.${value === "ended" ? "ended" : "active"}`), status, (value) => setStatus(value === "ended" ? "ended" : "active"))}
          </Field>
          {termKind === "fixed" || status === "ended" ? (
            <Field id={id("endDate")} label={t("fields.endDate")} error={errorText("endDate")} hint={dateHint}>
              <input id={id("endDate")} name="endDate" type="date" defaultValue={policy?.endDate ?? undefined} aria-invalid={invalid("endDate")} aria-describedby={describedBy("endDate")} className={INPUT_CLASSES} />
            </Field>
          ) : null}
          {status === "ended" ? (
            <Field id={id("endReason")} label={t("fields.endReason")} error={errorText("endReason")}>
              {select("endReason", END_REASONS, (value) => t(`endReasons.${value as (typeof END_REASONS)[number]}`), policy?.endReason ?? "")}
            </Field>
          ) : null}
        </div>
      </fieldset>

      <fieldset className="flex flex-col gap-4">
        <legend className="mb-2 text-md font-semibold">{t("form.sections.client")}</legend>
        <div role="radiogroup" aria-label={t("form.sections.client")} className="flex gap-4">
          {(["existing", "new"] as const).map((mode) => (
            <label key={mode} className="flex items-center gap-2 text-base">
              <input type="radio" name="clientMode" value={mode} checked={clientMode === mode} onChange={() => setClientMode(mode)} className="size-4 accent-(--k-accent)" />
              {mode === "existing" ? t("form.clientExisting") : t("form.clientNew")}
            </label>
          ))}
        </div>
        {clientMode === "existing" ? (
          <div className="flex flex-col gap-2">
            {client === null ? null : (
              <p className="text-base">
                <span className="font-medium">{client.name}</span>
              </p>
            )}
            <Field id={id("clientSearch")} label={t("form.clientSearch")} error={errorText("client.clientId")} hint={t("form.clientSearchHint")}>
              <input
                id={id("clientSearch")}
                type="search"
                value={clientQuery}
                onChange={(event) => setClientQuery(event.target.value)}
                autoComplete="off"
                aria-invalid={invalid("client.clientId")}
                aria-describedby={describedBy("client.clientId")}
                className={INPUT_CLASSES}
              />
            </Field>
            {matches === null || clientQuery.trim().length < 2 ? null : matches.length === 0 ? (
              <p className="text-sm text-fg-muted">{t("form.clientNone")}</p>
            ) : (
              <ul className="flex flex-col gap-1">
                {matches.map((match) => (
                  <li key={match.id}>
                    <label className="flex items-center gap-2 text-base">
                      <input type="radio" name="clientId" checked={client?.id === match.id} onChange={() => setClient({ id: match.id, name: match.name })} className="size-4 accent-(--k-accent)" />
                      {t("form.clientOf", { name: match.name, advisor: match.advisorName })}
                    </label>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            <div role="radiogroup" aria-label={t("clientKindLabel")} className="flex gap-4">
              {(["person", "company"] as const).map((kind) => (
                <label key={kind} className="flex items-center gap-2 text-base">
                  <input type="radio" name="clientKind" value={kind} checked={clientKind === kind} onChange={() => setClientKind(kind)} className="size-4 accent-(--k-accent)" />
                  {kind === "person" ? t("clientKinds.person") : t("clientKinds.company")}
                </label>
              ))}
            </div>
            <Field id={id("clientName")} label={t("clientFields.displayName")} error={errorText("client.client.displayName")}>
              <input id={id("clientName")} name="clientName" maxLength={160} aria-invalid={invalid("client.client.displayName")} aria-describedby={describedBy("client.client.displayName")} className={INPUT_CLASSES} />
            </Field>
            {clientKind === "company" ? (
              <Field id={id("ico")} label={t("clientFields.ico")} error={errorText("client.client.ico")}>
                <input id={id("ico")} name="ico" inputMode="numeric" maxLength={8} aria-invalid={invalid("client.client.ico")} aria-describedby={describedBy("client.client.ico")} className={INPUT_CLASSES} />
              </Field>
            ) : null}
            <div className="grid gap-4 sm:grid-cols-2">
              <Field id={id("email")} label={t("clientFields.email")} error={errorText("client.client.email")}>
                <input id={id("email")} name="email" type="email" maxLength={254} aria-invalid={invalid("client.client.email")} aria-describedby={describedBy("client.client.email")} className={INPUT_CLASSES} />
              </Field>
              <Field id={id("phone")} label={t("clientFields.phone")} error={errorText("client.client.phone")}>
                <input id={id("phone")} name="phone" type="tel" maxLength={30} aria-invalid={invalid("client.client.phone")} aria-describedby={describedBy("client.client.phone")} className={INPUT_CLASSES} />
              </Field>
            </div>
          </div>
        )}
      </fieldset>

      <fieldset className="flex flex-col gap-4">
        <legend className="mb-2 text-md font-semibold">{t("form.sections.premium")}</legend>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id={id("premium")} label={t("fields.premiumAnnual")} error={errorText("premiumAnnualMinor")}>
            <input
              id={id("premium")}
              name="premium"
              inputMode="decimal"
              required
              defaultValue={premiumDefault}
              aria-invalid={invalid("premiumAnnualMinor")}
              aria-describedby={describedBy("premiumAnnualMinor")}
              className={`${INPUT_CLASSES} text-right tabular-nums`}
            />
          </Field>
          <Field id={id("paymentFrequency")} label={t("fields.paymentFrequency")} error={errorText("paymentFrequency")}>
            {select("paymentFrequency", PAYMENT_FREQUENCIES, (value) => t(`frequencies.${value as (typeof PAYMENT_FREQUENCIES)[number]}`), policy?.paymentFrequency ?? "annual")}
          </Field>
          {VEHICLE_PRODUCTS.includes(productLine) ? (
            <Field id={id("vehicleCount")} label={t("fields.vehicleCount")} error={errorText("vehicleCount")}>
              <input
                id={id("vehicleCount")}
                name="vehicleCount"
                type="number"
                min={1}
                max={500}
                defaultValue={policy?.vehicleCount ?? 1}
                aria-invalid={invalid("vehicleCount")}
                aria-describedby={describedBy("vehicleCount")}
                className={`${INPUT_CLASSES} text-right tabular-nums`}
              />
            </Field>
          ) : null}
        </div>
      </fieldset>

      <fieldset className="flex flex-col gap-4">
        <legend className="mb-2 text-md font-semibold">{t("form.sections.advisor")}</legend>
        <Field id={id("advisorId")} label={t("fields.advisor")} error={errorText("advisorId")}>
          {select(
            "advisorId",
            options.advisors.map((advisor) => advisor.id),
            (value) => options.advisors.find((advisor) => advisor.id === value)?.name ?? value,
            policy?.advisorId ?? ownAdvisorId ?? (options.advisors.length === 1 ? (options.advisors[0]?.id ?? "") : ""),
          )}
        </Field>
        <Field id={id("note")} label={t("fields.note")} error={errorText("note")}>
          <textarea id={id("note")} name="note" maxLength={500} rows={3} defaultValue={policy?.note ?? ""} className={`${INPUT_CLASSES} h-auto py-2 md:h-auto`} />
        </Field>
      </fieldset>

      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={!hydrated || !online || saving} aria-busy={saving || undefined} className={buttonClasses("primary")}>
          {saving ? t("form.saving") : t("form.save")}
        </button>
        <Link href={policy === undefined ? `/app/${orgId}/book` : `/app/${orgId}/book/${policy.id}`} className={buttonClasses("ghost")}>
          {t("form.cancel")}
        </Link>
      </div>
    </form>
  );
}
