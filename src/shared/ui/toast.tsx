"use client";

import { CircleAlert, CircleCheck, X } from "lucide-react";
import {
  Button,
  Text,
  UNSTABLE_Toast as Toast,
  UNSTABLE_ToastContent as ToastContent,
  UNSTABLE_ToastQueue as ToastQueue,
  UNSTABLE_ToastRegion as ToastRegion,
} from "react-aria-components";

import { buttonClasses, ICON } from "./styles";

/**
 * Toasts (03 §14) behind one wrapper, so the unstable React Aria API is
 * touched in this file only (ADR 0014). Success with an action stays 6 s,
 * plain success 5 s, errors until closed; at most three are visible. The
 * text starts with its type for screen readers ("Hotovo: …", "Chyba: …").
 */

export interface ToastContentValue {
  tone: "success" | "error";
  message: string;
  action?: { label: string; onAction: () => void };
}

const queue = new ToastQueue<ToastContentValue>({ maxVisibleToasts: 3 });

export function toast(content: ToastContentValue): string {
  const timeout = content.tone === "error" ? undefined : content.action === undefined ? 5_000 : 6_000;
  return queue.add(content, timeout === undefined ? {} : { timeout });
}

export function closeToast(key: string): void {
  queue.close(key);
}

/** Closes every toast. The queue is module state, so it outlives a page's region (and a test). */
export function clearToasts(): void {
  queue.clear();
}

export function AppToastRegion({ label, closeLabel }: { label: string; closeLabel: string }) {
  return (
    <ToastRegion
      queue={queue}
      aria-label={label}
      className="fixed inset-x-2 bottom-(--k-tabbar) z-(--k-z-toast) flex flex-col gap-2 outline-none md:inset-x-auto md:right-4 md:bottom-4 md:w-90"
    >
      {({ toast: item }) => (
        <Toast toast={item} className="flex items-start gap-2 rounded-lg bg-raised p-3 shadow-bar outline-none">
          {item.content.tone === "error" ? (
            <CircleAlert size={16} {...ICON} className="mt-0.5 shrink-0 text-danger-text" />
          ) : (
            <CircleCheck size={16} {...ICON} className="mt-0.5 shrink-0 text-success-text" />
          )}
          <ToastContent className="min-w-0 flex-1">
            <Text slot="title" className="line-clamp-2 text-base text-fg">
              {item.content.message}
            </Text>
          </ToastContent>
          {item.content.action === undefined ? null : (
            <Button
              className={buttonClasses("link", "sm")}
              onPress={() => {
                item.content.action?.onAction();
                queue.close(item.key);
              }}
            >
              {item.content.action.label}
            </Button>
          )}
          <Button slot="close" aria-label={closeLabel} className={buttonClasses("ghost", "icon-sm")}>
            <X size={16} {...ICON} />
          </Button>
        </Toast>
      )}
    </ToastRegion>
  );
}
