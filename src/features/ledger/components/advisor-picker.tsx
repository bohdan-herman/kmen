"use client";

import { useRouter } from "next/navigation";

import { SelectField } from "@/shared/ui/select";

/** The manager's advisor switch on the payouts view; the advisor lives in the URL. */
export function AdvisorPicker({ label, options, selected, base }: { label: string; options: { id: string; name: string }[]; selected: string; base: string }) {
  const router = useRouter();
  return (
    <div className="w-full md:w-80">
      <SelectField
        label={label}
        options={options.map((option) => ({ id: option.id, label: option.name }))}
        selectedKey={selected}
        onSelectionChange={(key) => router.push(`${base}?advisor=${key}`)}
      />
    </div>
  );
}
