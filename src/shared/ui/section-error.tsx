import { CircleAlert } from "lucide-react";
import type { ReactNode } from "react";

import { ICON } from "./styles";

/** Recoverable section error (03 §22): what failed, one sentence, retry; the surrounding page stays. */
export function SectionError({ title, body, action }: { title: string; body: string; action: ReactNode }) {
  return (
    <div role="alert" className="flex max-w-prose flex-col gap-2 py-6">
      <p className="flex items-center gap-2 text-md font-semibold">
        <CircleAlert size={20} {...ICON} className="text-danger-text" />
        {title}
      </p>
      <p className="text-base text-fg-muted">{body}</p>
      <div>{action}</div>
    </div>
  );
}
