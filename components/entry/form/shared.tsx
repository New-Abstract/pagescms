"use client";

/**
 * Building blocks shared by the fields of the edit form: types, error and label helpers, the language switch and the item header actions.
 */

import { createContext, useContext } from "react";
import { Field } from "@/types/field";
import { interpolate } from "@/lib/schema";
import { t } from "@/lib/i18n";

export type BeforeSubmitHook = () => void | Promise<void>;
export type RegisterBeforeSubmitHook = (
  key: string,
  hook: BeforeSubmitHook,
) => () => void;

export type FieldWithReadonlyMeta = Field & {
  __inheritedReadonly?: boolean;
};

export type RenderFields = (
  fields: FieldWithReadonlyMeta[],
  parentName?: string,
  registerBeforeSubmitHook?: RegisterBeforeSubmitHook,
  runBeforeSubmitHooks?: () => Promise<void>,
  inheritedReadonly?: boolean,
  keyPrefix?: string,
) => React.ReactNode[];

export type NestedFieldProps = {
  field: FieldWithReadonlyMeta;
  fieldName: string;
  renderFields: RenderFields;
  registerBeforeSubmitHook?: RegisterBeforeSubmitHook;
  isOpen?: boolean;
  onToggleOpen?: () => void;
  index?: number;
  keyPrefix?: string;
};

export const hasFieldPathError = (errors: unknown, fieldName: string): boolean => {
  let current: unknown = errors;
  for (const part of fieldName.split(".")) {
    if (typeof current !== "object" || current === null || !(part in current)) {
      return false;
    }
    current = (current as Record<string, unknown>)[part];
  }
  return Boolean(current);
};

export const getCollapsibleItemLabel = (
  field: Field,
  fieldValues: unknown,
  index?: number,
): string => {
  if (
    typeof field.list === "object" &&
    field.list.collapsible &&
    typeof field.list.collapsible === "object" &&
    field.list.collapsible.summary
  ) {
    return interpolate(
      field.list.collapsible.summary,
      {
        index: index !== undefined ? `${index + 1}` : "",
        fields: fieldValues as Record<string, unknown>,
      },
      "fields",
    );
  }

  return (index !== undefined ? t("Item #{number}", { number: index + 1 }) : t("Item"));
};

export const hasCollapsibleSummary = (field: Field) =>
  typeof field.list === "object" &&
  !!field.list.collapsible &&
  typeof field.list.collapsible === "object" &&
  !!field.list.collapsible.summary;

export const hasExplicitReadonly = (field: Field) =>
  Boolean(field.readonly) &&
  !(field as FieldWithReadonlyMeta).__inheritedReadonly;

// Webstudio: a calmer form.
//
// - A text in more than one language ({ nl, de }) shows one box, in the
//   language picked at the top of the form, instead of a box per language.
// - Things that are rarely changed (hide, schedule, anchor name...) wait
//   under "More options" in each block.
// - Only one block or item of a list is open at a time.

const LANGUAGE_CODES = new Set([
  "nl", "de", "en", "fr", "es", "it", "pt", "pl", "da", "sv", "no", "nb", "fi",
  "tr", "cs", "hu", "ro", "el", "ru", "uk", "ar", "zh", "ja",
]);
const LANGUAGE_TYPES = new Set(["string", "text", "rich-text"]);

/** An object that holds the same text in several languages, e.g. { nl, de }. */
export const isLanguageObject = (field: Field | undefined | null) =>
  !!field &&
  field.type === "object" &&
  !field.list &&
  Array.isArray(field.fields) &&
  field.fields.length >= 2 &&
  field.fields.every(
    (sub) => !!sub && !sub.list && !sub.hidden && LANGUAGE_CODES.has(String(sub.name)) && LANGUAGE_TYPES.has(String(sub.type)),
  );

export type Language = { code: string; label: string };

export const collectLanguages = (fields: Field[] | undefined, found: Map<string, string> = new Map()) => {
  for (const field of fields ?? []) {
    if (!field || field.hidden) continue;
    if (isLanguageObject(field)) {
      for (const sub of field.fields!) {
        if (!found.has(sub.name)) found.set(sub.name, typeof sub.label === "string" && sub.label ? sub.label : sub.name.toUpperCase());
      }
      continue;
    }
    if (Array.isArray(field.fields)) collectLanguages(field.fields, found);
    if (Array.isArray(field.blocks)) {
      for (const block of field.blocks) {
        if (block && Array.isArray(block.fields)) collectLanguages(block.fields, found);
      }
    }
  }
  return found;
};

export const LanguageContext = createContext<string | null>(null);

/** The preview asks for a text in a language that is not shown: switch to it. */
export const LANGUAGE_EVENT = "webstudio:language";

export const isAdvancedField = (field: Field) =>
  field.advanced === true || (field.advanced !== false && field.type === "planning");

export const plainText = (value: unknown) =>
  typeof value === "string"
    ? value.replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim()
    : "";

export const shorten = (text: string, max = 90) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);

// "Bovenste beeld (hero, één keer)" -> "Bovenste beeld": the notes in brackets
// are for choosing a block, not for finding it again.
export const blockTypeName = (block: Field) =>
  String(block.label || block.name).replace(/\s*\([^)]*\)/g, "").trim() || String(block.label || block.name);

// On phones every level of nesting used to cost a column for the drag handle
// on the left and one for the bin on the right, until the fields inside were
// too narrow to read. There the handle and the bin go into the item's own
// header instead. The header of a nested item sets its own value, and the
// body of an item resets it, so the actions never end up one level too deep.
export const ItemHeaderActionsContext = createContext<React.ReactNode>(null);

export const ItemHeaderActions = () => {
  const actions = useContext(ItemHeaderActionsContext);
  if (!actions) return null;
  return (
    // Tapping the handle or the bin (or anything in its dialog) must not
    // also open or close the item.
    <span className="-my-1 flex shrink-0 items-center" onClick={(event) => event.stopPropagation()}>
      {actions}
    </span>
  );
};

export const NoItemHeaderActions = ({ children }: { children: React.ReactNode }) => (
  <ItemHeaderActionsContext.Provider value={null}>{children}</ItemHeaderActionsContext.Provider>
);
