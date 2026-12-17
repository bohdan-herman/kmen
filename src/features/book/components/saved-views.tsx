"use client";

import { ChevronDown, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { type FormEvent, useState } from "react";
import { Button, Menu, MenuItem, MenuTrigger, Popover, Separator } from "react-aria-components";

import { AppDialog } from "@/shared/ui/dialog";
import { ITEM, POPOVER } from "@/shared/ui/menu";
import { buttonClasses, DESCRIPTION_CLASSES, ICON, INPUT_CLASSES, LABEL_CLASSES } from "@/shared/ui/styles";

import type { BookViewState } from "../schemas";
import { deleteBookViewAction, saveBookViewAction } from "../server/actions";
import type { SavedViewDto } from "../server/views";
import type { StatusMessage } from "./status-line";

/** Saved views menu (03 §9.4): apply a view, save the current state, delete one's own views. */
export function ViewPicker({
  orgId,
  views,
  activeViewId,
  onApply,
  onSaveRequest,
  onStatus,
}: {
  orgId: string;
  views: SavedViewDto[];
  activeViewId: string | null;
  onApply: (view: SavedViewDto | null) => void;
  onSaveRequest: () => void;
  onStatus: (message: StatusMessage) => void;
}) {
  const t = useTranslations("Book");
  const active = views.find((view) => view.id === activeViewId);
  const remove = async (view: SavedViewDto) => {
    const result = await deleteBookViewAction(orgId, { viewId: view.id }).catch(() => null);
    onStatus(result?.ok === true ? { tone: "success", text: t("views.removed") } : { tone: "error", text: t("views.failed") });
    if (result?.ok === true && view.id === activeViewId) {
      onApply(null);
    }
  };
  return (
    <div className="flex items-center gap-1">
      <MenuTrigger>
        {/* The name starts with the visible text (WCAG 2.5.3 label in name), then says what the menu is. */}
        <Button aria-label={`${active?.name ?? t("views.none")} · ${t("views.label")}`} className={`${buttonClasses("secondary", "md")} max-w-72`}>
          <span className="truncate">{active?.name ?? t("views.none")}</span>
          <ChevronDown size={14} {...ICON} />
        </Button>
        <Popover placement="bottom start" offset={4} className={`${POPOVER} max-h-96 overflow-y-auto`}>
          <Menu aria-label={t("views.label")} className="flex flex-col outline-none">
            <MenuItem id="__all" onAction={() => onApply(null)} className={ITEM}>
              {t("views.none")}
            </MenuItem>
            {views.map((view) => (
              <MenuItem key={view.id} id={view.id} textValue={view.name} onAction={() => onApply(view)} className={ITEM}>
                <span className="truncate">{view.name}</span>
                {view.isShared ? <span className="text-xs text-fg-subtle">{t("views.sharedMarker")}</span> : null}
              </MenuItem>
            ))}
            <Separator className="my-1 h-px bg-line" />
            <MenuItem id="__save" onAction={onSaveRequest} className={ITEM}>
              {t("views.save")}
            </MenuItem>
          </Menu>
        </Popover>
      </MenuTrigger>
      {active?.isMine === true ? (
        <Button aria-label={t("views.remove", { name: active.name })} onPress={() => void remove(active)} className={buttonClasses("ghost", "icon-md")}>
          <Trash2 size={16} {...ICON} />
        </Button>
      ) : null}
    </div>
  );
}

/** Name the current table state and optionally share it with the office. */
export function SaveViewDialog({
  orgId,
  isOpen,
  onOpenChange,
  state,
  defaultName,
  onSaved,
}: {
  orgId: string;
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  state: BookViewState;
  defaultName: string;
  onSaved: (id: string) => void;
}) {
  const t = useTranslations("Book");
  const tc = useTranslations("Common");
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setSaving(true);
    setFailed(false);
    const result = await saveBookViewAction(orgId, { name: String(data.get("name") ?? ""), isShared: data.get("shared") === "on", state }).catch(() => null);
    setSaving(false);
    if (result?.ok === true) {
      onOpenChange(false);
      onSaved(result.value.id);
    } else {
      setFailed(true);
    }
  };
  return (
    <AppDialog title={t("views.saveTitle")} closeLabel={tc("close")} isOpen={isOpen} onOpenChange={onOpenChange} size="sm">
      <form onSubmit={(event) => void onSubmit(event)} className="flex flex-col gap-4">
        <div className="flex flex-col gap-1">
          <label htmlFor="view-name" className={LABEL_CLASSES}>
            {t("views.name")}
          </label>
          <input id="view-name" name="name" required maxLength={60} defaultValue={defaultName} aria-describedby="view-name-hint" className={INPUT_CLASSES} />
          <p id="view-name-hint" className={DESCRIPTION_CLASSES}>
            {t("views.nameHint")}
          </p>
        </div>
        <label className="flex items-center gap-2 text-base">
          <input type="checkbox" name="shared" className="size-4 accent-(--k-accent)" />
          {t("views.shared")}
        </label>
        {failed ? (
          <p role="alert" className="text-sm text-danger-text">
            {t("views.failed")}
          </p>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button onPress={() => onOpenChange(false)} className={buttonClasses("ghost")}>
            {tc("cancel")}
          </Button>
          <button type="submit" aria-busy={saving || undefined} disabled={saving} className={buttonClasses("primary")}>
            {t("views.submit")}
          </button>
        </div>
      </form>
    </AppDialog>
  );
}
