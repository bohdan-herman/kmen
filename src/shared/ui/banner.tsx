import type { ReactNode } from "react";

type Tone = "info" | "warning" | "neutral";

const TONES: Record<Tone, string> = {
  info: "bg-info-subtle text-info-text",
  warning: "bg-warning-subtle text-warning-text",
  neutral: "bg-sunken text-fg-muted",
};

/** Full-width strip below the top bar: icon, message, at most one action (03 §16). */
export function Banner({ tone, icon, children }: { tone: Tone; icon: ReactNode; children: ReactNode }) {
  return (
    <div className={`flex min-h-9 items-center gap-2 px-4 py-2 text-sm md:px-6 ${TONES[tone]}`}>
      <span className="shrink-0">{icon}</span>
      <p className="min-w-0">{children}</p>
    </div>
  );
}
