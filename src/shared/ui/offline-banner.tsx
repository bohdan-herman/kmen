"use client";

import { WifiOff } from "lucide-react";

import { Banner } from "./banner";
import { ICON } from "./styles";
import { useOnline } from "./use-online";

/** Shown while the browser is offline (03 §16); mutations explain why they are disabled. */
export function OfflineBanner({ message }: { message: string }) {
  const online = useOnline();
  if (online) {
    return null;
  }
  return (
    <div role="status">
      <Banner tone="warning" icon={<WifiOff size={16} {...ICON} />}>
        {message}
      </Banner>
    </div>
  );
}
