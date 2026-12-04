"use client";

/**
 * Webstudio phone: a text tapped on the website opens here, in a big box at
 * the bottom of the screen, instead of typing in the tiny site itself.
 * "Klaar" puts it on the page (the preview updates straight away); nothing
 * goes online until Save / Zet online.
 */

import { useEffect, useRef, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { t } from "@/lib/i18n";

export type PhoneTextEdit = {
  path: string;
  label: string;
  value: string;
  /** One line (a heading, a button) or more lines (a paragraph). */
  multiline: boolean;
  /** The text is part of a card or circle in a list: add another or remove it. */
  item?: { path: string; label: string; canAdd: boolean; canRemove: boolean };
};

export function PhoneTextSheet({
  edit,
  onClose,
  onDone,
  onItem,
}: {
  edit: PhoneTextEdit | null;
  onClose: () => void;
  onDone: (path: string, value: string) => void;
  onItem?: (action: "add" | "remove", path: string) => void;
}) {
  const [value, setValue] = useState("");
  const boxRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!edit) return;
    setValue(edit.value);
    // Cursor at the end, ready to type. An example text of a new block
    // ("Tik hier en typ: Kop") is selected, so typing replaces it.
    const isExample = edit.value.startsWith(t("Tap here and type: {label}", { label: "" }));
    const timer = window.setTimeout(() => {
      const box = boxRef.current;
      if (!box) return;
      box.focus();
      box.setSelectionRange(isExample ? 0 : box.value.length, box.value.length);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [edit]);

  const done = () => {
    if (!edit) return;
    const clean = edit.multiline ? value : value.replace(/\s*\n+\s*/g, " ");
    onDone(edit.path, clean);
  };

  return (
    <Sheet open={edit !== null} onOpenChange={(open) => { if (!open) onClose(); }}>
      <SheetContent side="bottom" className="max-h-[90dvh] gap-0 rounded-t-3xl p-0 [&>button]:hidden">
        <SheetHeader className="flex-row items-center justify-between gap-2 border-b px-3 py-2">
          <Button type="button" variant="ghost" className="h-11 px-3 text-base" onClick={onClose}>
            {t("Cancel")}
          </Button>
          <SheetTitle className="min-w-0 truncate text-center text-base">{edit?.label}</SheetTitle>
          <Button type="button" className="h-11 px-5 text-base font-semibold" onClick={done}>
            {t("Done")}
          </Button>
        </SheetHeader>
        <SheetDescription className="sr-only">{t("Change the text and tap Done.")}</SheetDescription>
        <div className="p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <textarea
            ref={boxRef}
            value={value}
            onChange={(event) => setValue(event.target.value)}
            onKeyDown={(event) => {
              if (!edit?.multiline && event.key === "Enter") {
                event.preventDefault();
                done();
              }
            }}
            rows={edit?.multiline ? 7 : 2}
            enterKeyHint={edit?.multiline ? "enter" : "done"}
            className="w-full resize-none rounded-2xl border bg-background p-4 text-lg leading-relaxed outline-none focus:border-primary focus:ring-2 focus:ring-primary/30"
          />
          {edit?.item && onItem && (edit.item.canAdd || edit.item.canRemove) && (
            <div className="mt-3 grid grid-cols-2 gap-2">
              {edit.item.canAdd && (
                <Button
                  type="button"
                  variant="outline"
                  className="h-12 gap-2 text-base"
                  onClick={() => { done(); onItem("add", edit.item!.path); }}
                >
                  <Plus className="size-5" />
                  {t("Add another")}
                </Button>
              )}
              {edit.item.canRemove && (
                <Button
                  type="button"
                  variant="outline"
                  className="h-12 gap-2 text-base text-destructive"
                  onClick={() => { onClose(); onItem("remove", edit.item!.path); }}
                >
                  <Trash2 className="size-5" />
                  {t("Remove")}
                </Button>
              )}
            </div>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
