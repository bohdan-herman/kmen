"use client";

import { Banner } from "./banner";
import { WifiOffIcon } from "./inline-icons";
import { useOnline } from "./use-online";

/** Shown while the browser is offline (03 §16); mutations explain why they are disabled. */
export function OfflineBanner({ message }: { message: string }) {
  const online = useOnline();
  if (online) {
    return null;
  }
  return (
    <div role="status">
      <Banner tone="warning" icon={<WifiOffIcon size={16} />}>
        {message}
      </Banner>
    </div>
  );
}
