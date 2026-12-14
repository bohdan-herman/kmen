"use client";

import { X } from "lucide-react";
import type { ReactNode } from "react";
import { Button, Dialog, Heading, Modal, ModalOverlay } from "react-aria-components";

import { buttonClasses, ICON } from "./styles";

// Phones: the sheet is pinned to the viewport's bottom edge and never wider than
// it (M9 review B2), whatever the page beneath it measures.
const OVERLAY =
  "fixed inset-0 z-(--k-z-overlay) bg-scrim transition duration-(--k-dur-3) ease-enter md:flex md:justify-center md:p-6 " +
  "data-entering:opacity-0 data-exiting:opacity-0 data-exiting:duration-(--k-dur-2) data-exiting:ease-exit";

const MODAL =
  "fixed inset-x-0 bottom-0 flex w-full flex-col bg-raised md:static md:max-h-11/12 shadow-dialog outline-none transition duration-(--k-dur-3) ease-enter " +
  "md:rounded-lg data-entering:translate-y-(--k-shift-md) data-exiting:translate-y-(--k-shift-md) data-exiting:duration-(--k-dur-2)";

const WIDTHS = { sm: "md:max-w-dialog-sm", md: "md:max-w-dialog-md", lg: "md:max-w-dialog-lg" } as const;

/**
 * `center`: the usual dialog. `top`: a tall dialog whose content grows while
 * open (the column mapper) stays anchored instead of jumping (M9 review m12).
 */
const ANCHORS = { center: "md:items-center", top: "md:items-start md:pt-16" } as const;

/** `sheet`: a bottom sheet up to 90 % high on phones; `full`: the whole phone screen (the column mapper, m13). */
const PHONE = { sheet: "max-h-9/10 rounded-t-lg", full: "top-0" } as const;

interface AppDialogProps {
  title: string;
  closeLabel: string;
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  size?: keyof typeof WIDTHS;
  /** Confirmations focus the title; forms focus their first field (03 §12). */
  role?: "dialog" | "alertdialog";
  anchor?: keyof typeof ANCHORS;
  phone?: keyof typeof PHONE;
  children: ReactNode;
}

/**
 * Dialog on desktop, bottom sheet below 768 px (03 §12): focus trapped and
 * returned to the trigger, Esc closes, a visible close button (drag is never
 * the only way out).
 */
export function AppDialog({ title, closeLabel, isOpen, onOpenChange, size = "md", role = "dialog", anchor = "center", phone = "sheet", children }: AppDialogProps) {
  return (
    <ModalOverlay isOpen={isOpen} onOpenChange={onOpenChange} isDismissable className={`${OVERLAY} ${ANCHORS[anchor]}`}>
      <Modal className={`${MODAL} ${PHONE[phone]} ${WIDTHS[size]}`}>
        <Dialog role={role} className="flex min-h-0 flex-1 flex-col outline-none">
          <div className="flex items-start justify-between gap-4 px-6 pt-5">
            <Heading slot="title" className="text-lg font-semibold">
              {title}
            </Heading>
            <Button slot="close" aria-label={closeLabel} className={`${buttonClasses("ghost", "icon-md")} -mr-2`}>
              <X size={16} {...ICON} className="shrink-0" />
            </Button>
          </div>
          <div className="min-h-0 overflow-y-auto pb-[env(safe-area-inset-bottom)]">
            <div className="px-6 pt-4 pb-6">{children}</div>
          </div>
        </Dialog>
      </Modal>
    </ModalOverlay>
  );
}
