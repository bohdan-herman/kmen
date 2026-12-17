"use client";

import { ArrowDown, ArrowUp } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useOptimistic, useState, useTransition } from "react";
import { Button, Input, Label, TextField } from "react-aria-components";

import { type NormalizationRule, policyKey } from "@/shared/policy-key";
import { buttonClasses, ICON, INPUT_CLASSES, LABEL_CLASSES } from "@/shared/ui/styles";

import type { InsurerRulesDto, RuleDto } from "../server/rules";

type Outcome = { ok: true; value: { rulesVersion: number } } | { ok: false; code: string };

interface RulesSettingsProps {
  orgId: string;
  insurers: InsurerRulesDto[];
  move: (input: { orgId: string; ruleId: string; direction: "up" | "down" }) => Promise<Outcome>;
  setActive: (input: { orgId: string; ruleId: string; active: boolean }) => Promise<Outcome>;
}

type Change = { type: "move"; ruleId: string; direction: "up" | "down" } | { type: "active"; ruleId: string; active: boolean };

function applyChange(rules: RuleDto[], change: Change): RuleDto[] {
  const index = rules.findIndex((rule) => rule.ruleId === change.ruleId);
  if (index === -1) {
    return rules;
  }
  if (change.type === "active") {
    return rules.map((rule) => (rule.ruleId === change.ruleId ? { ...rule, active: change.active } : rule));
  }
  const target = index + (change.direction === "up" ? -1 : 1);
  const moved = rules[index];
  const other = rules[target];
  if (moved === undefined || other === undefined) {
    return rules;
  }
  const next = [...rules];
  next[target] = moved;
  next[index] = other;
  return next;
}

/**
 * Settings › Rules (04-screens §11, US-23): each insurer's rules in order, in
 * plain words, with buttons to reorder (never drag-only) and to switch a rule
 * off, and a test field that shows the key a raw number gets with the active
 * rules. Changes apply optimistically and roll back on failure; the server
 * re-matches the insurer's open imports in the background.
 */
export function RulesSettings({ orgId, insurers, move, setActive }: RulesSettingsProps) {
  const t = useTranslations("Rules");
  if (insurers.length === 0) {
    return <p className="max-w-prose text-md text-fg-muted">{t("noInsurers")}</p>;
  }
  return (
    <div className="flex flex-col gap-8">
      {insurers.map((insurer) => (
        <InsurerRules key={insurer.insurerId} orgId={orgId} insurer={insurer} move={move} setActive={setActive} />
      ))}
    </div>
  );
}

function InsurerRules({ orgId, insurer, move, setActive }: { orgId: string; insurer: InsurerRulesDto } & Pick<RulesSettingsProps, "move" | "setActive">) {
  const t = useTranslations("Rules");
  const tl = useTranslations("Lines");
  const titleId = useId();
  const [rules, applyOptimistic] = useOptimistic(insurer.rules, applyChange);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [sample, setSample] = useState("");
  const active: NormalizationRule[] = rules.filter((rule) => rule.active).map((rule) => ({ op: rule.op, arg: rule.arg }));

  const run = (change: Change) => {
    setError(null);
    startTransition(async () => {
      applyOptimistic(change);
      const result =
        change.type === "move"
          ? await move({ orgId, ruleId: change.ruleId, direction: change.direction })
          : await setActive({ orgId, ruleId: change.ruleId, active: change.active });
      if (!result.ok) {
        setError(t("failed"));
      }
    });
  };

  return (
    <section aria-labelledby={titleId} className="flex max-w-form flex-col gap-3">
      <h2 id={titleId} className="text-lg font-semibold">
        <span className="mr-2 font-mono text-sm text-fg-muted">{insurer.shortCode}</span>
        {insurer.name}
      </h2>
      <p className="text-sm text-fg-muted">{t("version", { version: insurer.rulesVersion })}</p>
      {rules.length === 0 ? (
        <p className="text-sm text-fg-muted">{t("empty")}</p>
      ) : (
        <ol className="flex flex-col rounded-lg border border-line" aria-busy={pending}>
          {rules.map((rule, index) => {
            const words = tl(`rules.${rule.op}`, { arg: rule.arg ?? "" });
            return (
              <li key={rule.ruleId} className="flex items-center gap-2 border-b border-line px-3 py-2 last:border-b-0">
                <span className="w-6 text-right text-sm text-fg-muted tabular-nums">{index + 1}.</span>
                <span className={`flex-1 ${rule.active ? "text-fg" : "text-fg-subtle line-through"}`}>{words}</span>
                {rule.active ? null : <span className="text-sm text-fg-muted">{t("off")}</span>}
                <Button
                  aria-label={t("moveUp", { rule: words })}
                  className={buttonClasses("ghost", "icon-sm")}
                  isDisabled={index === 0 || pending}
                  onPress={() => run({ type: "move", ruleId: rule.ruleId, direction: "up" })}
                >
                  <ArrowUp size={16} {...ICON} />
                </Button>
                <Button
                  aria-label={t("moveDown", { rule: words })}
                  className={buttonClasses("ghost", "icon-sm")}
                  isDisabled={index === rules.length - 1 || pending}
                  onPress={() => run({ type: "move", ruleId: rule.ruleId, direction: "down" })}
                >
                  <ArrowDown size={16} {...ICON} />
                </Button>
                <Button className={buttonClasses("secondary", "sm")} isDisabled={pending} onPress={() => run({ type: "active", ruleId: rule.ruleId, active: !rule.active })}>
                  {rule.active ? t("disable") : t("enable")}
                </Button>
              </li>
            );
          })}
        </ol>
      )}
      {error === null ? null : (
        <p role="alert" className="text-sm text-danger-text">
          {error}
        </p>
      )}
      <TextField value={sample} onChange={setSample} className="flex flex-col gap-1">
        <Label className={LABEL_CLASSES}>{t("testLabel")}</Label>
        {/* The placeholder is this insurer's own number from its latest statement, never another insurer's (M9 review m23). */}
        <Input placeholder={insurer.numberExample ?? undefined} className={`${INPUT_CLASSES} max-w-xs font-mono`} />
      </TextField>
      {/* Mono only for the numbers themselves (02 §3). */}
      <p aria-live="polite" className="text-sm text-fg-muted">
        {sample.trim() === "" ? t("testHint") : <TestResult raw={sample.trim()} policyKey={policyKey(sample, active)} noKey={t("noKey")} />}
      </p>
    </section>
  );
}

function TestResult({ raw, policyKey: key, noKey }: { raw: string; policyKey: string; noKey: string }) {
  return (
    <>
      <span className="font-mono text-fg">{raw}</span> → {key === "" ? noKey : <span className="font-mono text-fg">{key}</span>}
    </>
  );
}
