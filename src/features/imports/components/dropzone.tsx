"use client";

import { FileSpreadsheet } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRef, useState } from "react";
import { Button, DropZone, isFileDropItem, Text } from "react-aria-components";

import { buttonClasses, ICON } from "@/shared/ui/styles";
import { useHydrated } from "@/shared/ui/use-hydrated";

/** The picker suggests these; the type is decided by the bytes, never by the name (ADR 0007). */
export const ACCEPTED_TYPES = [
  ".xlsx",
  ".csv",
  ".txt",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "text/csv",
  "text/plain",
];

interface StatementDropZoneProps {
  onFiles: (files: File[]) => void;
  /** The person is about to add files: the picker is opening or files are dragged over. */
  onIntent?: () => void;
  /** The first-run zone fills the page; after files are added it is a compact strip. */
  compact: boolean;
  isDisabled?: boolean;
}

/**
 * Drop zone and picker (03-components §27): the zone is a button that opens
 * the picker, so dragging is never the only way; phones get the button only.
 * Until hydration it is a disabled look-alike: DropZone's hidden button
 * carries an inline `style` attribute, which the CSP blocks in server HTML
 * (ADR 0015). The picker is our own: React Aria's FileTrigger hides its
 * input with an inline style the CSP refused, so the browser's English
 * "Choose Files" control showed (M9 review M1); ours is hidden by a class.
 */
export function StatementDropZone({ onFiles, onIntent, compact, isDisabled = false }: StatementDropZoneProps) {
  const t = useTranslations("Import");
  const hydrated = useHydrated();
  const [dropTarget, setDropTarget] = useState(false);
  const buttonClass = buttonClasses(compact ? "secondary" : "primary", compact ? "sm" : "md");
  const zoneClass = `hidden flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-control p-6 text-center md:flex ${compact ? "min-h-24" : "min-h-40"} data-drop-target:border-accent-line data-drop-target:bg-accent-subtle`;

  if (!hydrated) {
    const placeholder = (
      <button type="button" className={buttonClass} disabled>
        {t("choose")}
      </button>
    );
    return (
      <>
        <div className="md:hidden">{placeholder}</div>
        <div className={zoneClass}>
          <FileSpreadsheet size={24} {...ICON} className="text-fg-subtle" />
          <span className="text-md font-semibold text-fg">{t("dropTitle")}</span>
          <p className="text-sm text-fg-muted">{t("dropTypes")}</p>
          {placeholder}
        </div>
      </>
    );
  }

  const picker = <FilePicker label={t("choose")} className={buttonClass} isDisabled={isDisabled} onFiles={onFiles} onOpen={onIntent} />;

  return (
    <>
      <div className="md:hidden">{picker}</div>
      <DropZone
        isDisabled={isDisabled}
        getDropOperation={(types) => (types.has("Files") || [...ACCEPTED_TYPES].some((type) => types.has(type)) ? "copy" : "cancel")}
        onDropEnter={() => {
          setDropTarget(true);
          onIntent?.();
        }}
        onDropExit={() => setDropTarget(false)}
        onDrop={(event) => {
          setDropTarget(false);
          void Promise.all(event.items.filter(isFileDropItem).map((item) => item.getFile())).then(onFiles);
        }}
        className={zoneClass}
      >
        <FileSpreadsheet size={24} {...ICON} className="text-fg-subtle" />
        <Text slot="label" className="text-md font-semibold text-fg">
          {dropTarget ? t("dropActive") : t("dropTitle")}
        </Text>
        <p className="text-sm text-fg-muted">{t("dropTypes")}</p>
        {picker}
      </DropZone>
    </>
  );
}

/** A button that opens the browser's file picker; the input itself is never shown. */
function FilePicker({ label, className, isDisabled, onFiles, onOpen }: { label: string; className: string; isDisabled: boolean; onFiles: (files: File[]) => void; onOpen: (() => void) | undefined }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <Button
        className={className}
        isDisabled={isDisabled}
        onPress={() => {
          input.current?.click();
          onOpen?.();
        }}
      >
        {label}
      </Button>
      <input
        ref={input}
        type="file"
        multiple
        accept={ACCEPTED_TYPES.join(",")}
        tabIndex={-1}
        aria-hidden
        className="hidden"
        onChange={(event) => {
          const files = Array.from(event.currentTarget.files ?? []);
          // Cleared so that picking the same file again still reports it.
          event.currentTarget.value = "";
          if (files.length > 0) {
            onFiles(files);
          }
        }}
      />
    </>
  );
}
