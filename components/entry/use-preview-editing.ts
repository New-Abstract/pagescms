"use client";

import { useCallback, useMemo, useRef, useState, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import { toast } from "sonner";
import { t } from "@/lib/i18n";
import { initializeState } from "@/lib/schema";
import { selectInForm } from "@/lib/preview-select";
import {
  buildEditMap,
  fillExampleTexts,
  findFieldAtPath,
  newListItem,
  parsePreviewBlockAction,
  parsePreviewEdit,
  patchRichLeaf,
} from "@/lib/preview-edit";
import type { Field } from "@/types/field";
import type { TapMode } from "@/lib/mobile-setup";
import type { EntryFormApi } from "./entry-form";

import { SHEET_QUERY, isWideScreen } from "@/hooks/use-phone";

/** Asks the preview to scroll to and highlight a block (detail: its path, e.g. "secties.3"). */
export const PREVIEW_FOCUS_EVENT = "webstudio:preview-focus";

/**
 * Editing straight in the live preview (typing, photos, adding, moving,
 * copying and removing blocks), moved out of entry.tsx. The form stays the
 * one place that holds the values.
 */
export function usePreviewEditing({
  entryFields,
  previewUrl,
  previewValues,
  schemaList,
  formApiRef,
  changeVersionRef,
  setHasRegisteredChanges,
  setTapHint,
  setIsPreviewOpenMobile,
  setPreviewPhoto,
  openTextRef,
}: {
  entryFields: unknown;
  previewUrl: string | null | undefined;
  previewValues: Record<string, unknown> | null;
  schemaList: unknown;
  formApiRef: MutableRefObject<EntryFormApi | null>;
  changeVersionRef: MutableRefObject<number>;
  setHasRegisteredChanges: Dispatch<SetStateAction<boolean>>;
  setTapHint: Dispatch<SetStateAction<TapMode | null>>;
  setIsPreviewOpenMobile: Dispatch<SetStateAction<boolean>>;
  setPreviewPhoto: Dispatch<SetStateAction<{ field: Field; path: string; current: string } | null>>;
  /** Phone: open the big text box for this field (set by the entry screen). */
  openTextRef?: MutableRefObject<((field: string) => void) | null>;
}) {
  // Editing straight in the preview: typing in a text, and adding, moving,
  // copying or removing blocks. The preview only says what changed; the form
  // stays the one place that holds the values, so Save works as always.
  const editMap = useMemo(() => {
    if (!previewUrl || schemaList === true || !previewValues) return null;
    return buildEditMap(entryFields as Field[], previewValues);
  }, [entryFields, previewUrl, previewValues, schemaList]);
  const editMapRef = useRef(editMap);
  editMapRef.current = editMap;
  const registerChange = useCallback(() => {
    changeVersionRef.current += 1;
    setHasRegisteredChanges(true);
  }, [changeVersionRef, setHasRegisteredChanges]);
  const handlePreviewEdit = useCallback((data: unknown) => {
    setTapHint(null);
    const api = formApiRef.current;
    const map = editMapRef.current;
    if (!api || !map) return;
    const edit = parsePreviewEdit(data, map);
    if (!edit) return;
    if ("leaf" in edit) {
      const current = api.getValues(edit.field);
      if (typeof current !== "string") return;
      const next = patchRichLeaf(current, edit.leaf, edit.texts);
      if (next === null || next === current) return;
      api.setValue(edit.field, next);
    } else {
      if (api.getValues(edit.field) === edit.value) return;
      api.setValue(edit.field, edit.value);
    }
    registerChange();
  }, [formApiRef, registerChange, setTapHint]);

  const handlePreviewPhoto = useCallback((path: string, chosen: string) => {
    const api = formApiRef.current;
    setPreviewPhoto(null);
    if (!api) return;
    const before = api.getValues(path);
    if (before === chosen) return;
    api.setValue(path, chosen);
    registerChange();
    toast.success(t("Photo replaced."), {
      action: {
        label: t("Undo"),
        onClick: () => {
          formApiRef.current?.setValue(path, before);
          registerChange();
        },
      },
      duration: 8000,
    });
  }, [formApiRef, registerChange, setPreviewPhoto]);

  const [addBlock, setAddBlock] = useState<{ list: string; index: number; label: string; blocks: { name: string; label: string }[] } | null>(null);
  const openNewItem = useCallback(async (path: string) => {
    // Show the new block in the form, so it can be filled in. On a phone the
    // preview closes for that; an empty block has nothing to show yet.
    await new Promise((resolve) => setTimeout(resolve, 120));
    if (!isWideScreen()) {
      setIsPreviewOpenMobile(false);
      toast.success(t("Fill it in here. Then tap Preview to see it on your website."), { duration: 5000 });
    }
    await new Promise((resolve) => setTimeout(resolve, 60));
    const form = document.getElementById("entry-form");
    if (form) await selectInForm(form, { path });
  }, [setIsPreviewOpenMobile]);
  const insertItem = useCallback(async (list: string, index: number, blockName?: string) => {
    const api = formApiRef.current;
    if (!api) return;
    await api.syncEditors();
    const values = api.getValues(list);
    const field = findFieldAtPath(entryFields as Field[], (api.getValues() as Record<string, unknown>) || {}, list);
    if (!Array.isArray(values) || !field) return;
    const item = newListItem(field, blockName, initializeState);
    if (!item) return;
    // On a phone the site stays open: the new block gets example texts so it
    // shows up right away, the site scrolls to it, and its first text opens.
    const onPhone = window.matchMedia(SHEET_QUERY).matches && Boolean(openTextRef);
    let firstText: string | null = null;
    if (onPhone) {
      const block = field.type === "block" ? field.blocks?.find((entry) => entry.name === blockName) : null;
      const itemFields = (block ? block.fields : field.fields) as Field[] | undefined;
      const language = document.querySelector('[data-language-switch] [role="radio"][aria-checked="true"]')?.textContent?.trim();
      firstText = fillExampleTexts(itemFields, item, `${list}.${index}`, (label) => t("Tap here and type: {label}", { label }), initializeState, language);
    }
    const next = [...values];
    next.splice(index, 0, item);
    api.setValue(list, next);
    registerChange();
    if (!onPhone) {
      void openNewItem(`${list}.${index}`);
      return;
    }
    window.dispatchEvent(new CustomEvent(PREVIEW_FOCUS_EVENT, { detail: `${list}.${index}` }));
    if (firstText) {
      const path = firstText;
      window.setTimeout(() => openTextRef?.current?.(path), 400);
    } else {
      toast.success(t("Added. Tap its text or photo to change it."), { duration: 5000 });
    }
  }, [entryFields, formApiRef, openNewItem, openTextRef, registerChange]);

  const handlePreviewBlock = useCallback(async (data: unknown) => {
    const api = formApiRef.current;
    const map = editMapRef.current;
    if (!api || !map) return;
    const action = parsePreviewBlockAction(data, map);
    if (!action) return;
    const item = map.items[action.path];
    const list = map.lists[item.list];
    if (!list) return;
    await api.syncEditors();
    const values = api.getValues(item.list);
    if (!Array.isArray(values) || values.length !== list.count) return;
    if (action.action === "add") {
      if (!list.canAdd) return;
      // On a phone, + next to a card or circle (an item inside a block): a new
      // one that looks like this one, right on the site, ready to tap and change.
      // An empty one would show nothing to tap.
      if (window.matchMedia(SHEET_QUERY).matches && item.list.includes(".") && !list.blocks && values[item.index] != null) {
        const next = [...values];
        next.splice(item.index + 1, 0, JSON.parse(JSON.stringify(values[item.index])));
        api.setValue(item.list, next);
        registerChange();
        toast.success(t("Added. Tap its text or photo to change it."), { duration: 5000 });
        return;
      }
      if (list.blocks && list.blocks.length === 0) return;
      if (list.blocks && list.blocks.length > 1) {
        setAddBlock({ list: item.list, index: item.index + 1, label: list.label, blocks: list.blocks });
      } else {
        await insertItem(item.list, item.index + 1, list.blocks?.[0]?.name);
      }
      return;
    }
    if (action.action === "copy") {
      if (!list.canAdd || item.once) return;
      const next = [...values];
      next.splice(item.index + 1, 0, JSON.parse(JSON.stringify(values[item.index])));
      api.setValue(item.list, next);
      registerChange();
      return;
    }
    if (action.action === "remove") {
      if (!list.canRemove) return;
      const before = values;
      api.setValue(item.list, values.filter((_, index) => index !== item.index));
      registerChange();
      toast.success(t("\"{label}\" removed.", { label: item.label }), {
        action: {
          label: t("Undo"),
          onClick: () => {
            formApiRef.current?.setValue(item.list, before);
            registerChange();
          },
        },
        duration: 8000,
      });
      return;
    }
    if (action.action === "move" && action.to) {
      const to = map.items[action.to].index;
      const next = [...values];
      const [moved] = next.splice(item.index, 1);
      next.splice(to, 0, moved);
      api.setValue(item.list, next);
      registerChange();
    }
  }, [formApiRef, insertItem, registerChange]);

  return {
    editMap,
    editMapRef,
    registerChange,
    handlePreviewEdit,
    handlePreviewPhoto,
    addBlock,
    setAddBlock,
    insertItem,
    handlePreviewBlock,
  };
}
