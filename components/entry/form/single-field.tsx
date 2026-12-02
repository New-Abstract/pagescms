"use client";

/**
 * One field of the form: picks the right editor for its type, with label, tip, languages and "Meer opties".
 */

import { FieldTip } from "@/components/entry/field-tip";
import { RdwLookup } from "@/components/entry/rdw-lookup";
import {
  useState,
  useMemo,
  useId,
  useContext,
} from "react";
import { useFormContext, useWatch } from "react-hook-form";
import { editComponents } from "@/fields/registry";
import { cn } from "@/lib/utils";
import {
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Ban,
  Asterisk,
  ChevronRight,
  Search,
} from "lucide-react";
import { t } from "@/lib/i18n";
import { SeoPreview } from "@/components/seo-preview";
import { AiHelpButton } from "@/components/ai-help";
import { FieldWithReadonlyMeta, LanguageContext, RegisterBeforeSubmitHook, RenderFields, hasExplicitReadonly, hasFieldPathError, isLanguageObject, plainText, shorten } from "./shared";
import { BlocksField } from "./blocks-field";
import { ObjectField } from "./object-field";

type ExtraFieldProps = {
  field: FieldWithReadonlyMeta;
  fieldName: string;
  renderFields: RenderFields;
  registerBeforeSubmitHook?: RegisterBeforeSubmitHook;
  onChangeRegistered?: () => void;
  showLabel?: boolean;
  keyPrefix?: string;
};

// A text in several languages: one box with the field's own name, in the
// language picked at the top of the form. The other languages stay in the page
// (hidden), so saving, the preview and click-to-edit work as before. An empty
// translation shows the first language's text in grey.
const LanguageField = ({
  field,
  fieldName,
  renderFields,
  registerBeforeSubmitHook,
  onChangeRegistered,
  showLabel = true,
  keyPrefix,
}: ExtraFieldProps) => {
  const language = useContext(LanguageContext);
  const { control } = useFormContext();
  const subs = field.fields ?? [];
  const first = subs[0];
  const firstValue = useWatch({ control, name: `${fieldName}.${first?.name}` });
  const active = subs.find((sub) => sub.name === language) ?? first;
  const label = field.label === false ? false : field.label || undefined;
  const description =
    field.description || (typeof first?.description === "string" ? first.description : undefined);
  const hint = shorten(plainText(firstValue));

  return (
    <div data-field={fieldName} className="grid">
      {subs.map((sub) => {
        const isActive = sub.name === active?.name;
        const shown: FieldWithReadonlyMeta = {
          ...sub,
          // Without a label of its own (a text inside a list item) the box
          // keeps the language's name, so it is still clear what it is.
          // In a second language the name says which one, e.g. "Kop · Duits".
          label:
            label === false
              ? false
              : label && sub.name !== first?.name
                ? `${label} · ${sub.label || sub.name.toUpperCase()}`
                : label ?? sub.label,
          description,
          readonly: sub.readonly || field.readonly,
          __inheritedReadonly: !sub.readonly && Boolean(field.readonly),
          options: {
            ...(sub.options ?? {}),
            ...(sub.name !== first?.name && hint ? { placeholder: hint } : {}),
          },
        };
        return (
          <div key={sub.name} data-language={sub.name} className={isActive ? "" : "hidden"}>
            <SingleField
              field={shown}
              fieldName={`${fieldName}.${sub.name}`}
              keyPrefix={keyPrefix ? `${keyPrefix}.${sub.name}` : undefined}
              renderFields={renderFields}
              registerBeforeSubmitHook={registerBeforeSubmitHook}
              onChangeRegistered={onChangeRegistered}
              showLabel={showLabel}
            />
          </div>
        );
      })}
    </div>
  );
};

// A box that is one closed row until it is tapped. Its body follows the
// header directly, so click-to-edit in the preview can open it.
export const Fold = ({
  title,
  icon,
  names,
  dashed = false,
  children,
}: {
  title: React.ReactNode;
  icon?: React.ReactNode;
  /** Field names inside: the box opens by itself when one of them has an error. */
  names: string[];
  dashed?: boolean;
  children: React.ReactNode;
}) => {
  const [open, setOpen] = useState(false);
  const {
    formState: { errors },
  } = useFormContext();
  const hasErrors = names.some((name) => hasFieldPathError(errors, name));
  const isOpen = open || hasErrors;
  return (
    <div className={cn("rounded-lg border", dashed && "border-dashed")}>
      <header
        role="button"
        tabIndex={0}
        aria-expanded={isOpen}
        className={cn(
          "flex min-h-12 cursor-pointer items-center gap-x-2.5 rounded-lg px-3 text-base sm:text-sm transition-colors hover:bg-muted",
          dashed ? "text-muted-foreground hover:text-foreground" : "font-medium",
          isOpen && "rounded-b-none",
        )}
        onClick={() => setOpen(!isOpen)}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            setOpen(!isOpen);
          }
        }}
      >
        {icon}
        <span className={cn("min-w-0 flex-1 truncate", hasErrors && "text-destructive")}>{title}</span>
        <ChevronRight className={cn("size-4 shrink-0 text-muted-foreground transition-transform", isOpen && "rotate-90")} />
      </header>
      <div className={cn("grid gap-6 border-t p-3 sm:p-4", dashed && "border-dashed", isOpen ? "" : "hidden")}>
        {children}
      </div>
    </div>
  );
};

const FoldField = ({
  field,
  fieldName,
  renderFields,
  registerBeforeSubmitHook,
  keyPrefix,
}: ExtraFieldProps) => (
  <FormItem data-field={fieldName}>
    <Fold
      title={field.label || field.name}
      icon={(field.options as any)?.seo ? <Search className="size-4 shrink-0 text-muted-foreground" /> : undefined}
      names={[fieldName]}
    >
      {renderFields(
        field.fields || [],
        fieldName,
        registerBeforeSubmitHook,
        undefined,
        Boolean(field.readonly),
        keyPrefix,
      )}
      {(field.options as any)?.seo && <SeoPreview fieldName={fieldName} field={field} />}
    </Fold>
  </FormItem>
);

export const SingleField = ({
  field,
  fieldName,
  renderFields,
  registerBeforeSubmitHook,
  onChangeRegistered,
  showLabel = true,
  isOpen = true,
  toggleOpen = () => {},
  index = 0,
  keyPrefix,
}: {
  field: FieldWithReadonlyMeta;
  fieldName: string;
  renderFields: RenderFields;
  registerBeforeSubmitHook?: RegisterBeforeSubmitHook;
  onChangeRegistered?: () => void;
  showLabel?: boolean;
  isOpen?: boolean;
  toggleOpen?: () => void;
  index?: number;
  keyPrefix?: string;
}) => {
  const {
    control,
    formState: { errors },
  } = useFormContext();
  const isRichTextField = field.type === "rich-text";
  // The rich-text editor puts its source switch and writing help here.
  const showLabelSlot = isRichTextField;
  // Webstudio writing help next to short and long texts (`options.ai: false` = off).
  const hasAiHelp = (field.type === "string" || field.type === "text")
    && !field.list
    && (field.options as any)?.ai !== false;
  const shouldShowFieldMeta =
    showLabel && (field.label !== false || field.required || showLabelSlot || hasAiHelp);
  const rawLabelSlotId = useId();
  const labelSlotId = useMemo(
    () => `field-label-slot-${rawLabelSlotId.replace(/[^a-zA-Z0-9_-]/g, "")}`,
    [rawLabelSlotId],
  );

  const isCollapsible = !!(
    field.list &&
    !(typeof field.list === "object" && field.list?.collapsible === false)
  );

  if (isLanguageObject(field)) {
    return (
      <LanguageField
        field={field}
        fieldName={fieldName}
        renderFields={renderFields}
        registerBeforeSubmitHook={registerBeforeSubmitHook}
        onChangeRegistered={onChangeRegistered}
        showLabel={showLabel}
        keyPrefix={keyPrefix}
      />
    );
  }

  // "Google en delen" (and any object marked collapsible) is one closed row.
  if (
    field.type === "object" &&
    !field.list &&
    ((field.options as any)?.seo || (field.collapsible && !(typeof field.collapsible === "object" && field.collapsible.collapsed === false)))
  ) {
    return (
      <FoldField
        field={field}
        fieldName={fieldName}
        renderFields={renderFields}
        registerBeforeSubmitHook={registerBeforeSubmitHook}
        keyPrefix={keyPrefix}
      />
    );
  }

  if (["object", "block"].includes(field.type)) {
    const hasErrors = () => hasFieldPathError(errors, fieldName);
    const NestedComponent = field.type === "block" ? BlocksField : ObjectField;

    return (
      <FormItem key={fieldName} data-field={fieldName}>
        {shouldShowFieldMeta && (
          <div className="flex items-center h-5 gap-x-2">
            {field.label !== false && (
              <Label className={hasErrors() ? "text-destructive" : ""}>
                {field.label || field.name}
              </Label>
            )}
            <FieldTip field={field} />
            {field.required && (
              <Badge variant="secondary" className="text-muted-foreground">
                <Asterisk className="-ml-1 -mr-0.5" />
                {t("Required")}
              </Badge>
            )}
            {hasExplicitReadonly(field) && (
              <Badge variant="secondary" className="text-muted-foreground">
                <Ban className="-ml-0.5" />
                {t("Readonly")}
              </Badge>
            )}
          </div>
        )}
        <NestedComponent
          field={field}
          fieldName={fieldName}
          keyPrefix={keyPrefix}
          renderFields={renderFields}
          registerBeforeSubmitHook={registerBeforeSubmitHook}
          isOpen={isOpen}
          onToggleOpen={isCollapsible ? toggleOpen : undefined}
          index={isCollapsible ? index : undefined}
        />
      </FormItem>
    );
  } else {
    let FieldComponent;

    if (typeof field.type === "string" && editComponents[field.type]) {
      FieldComponent = editComponents[field.type];
    } else {
      console.warn(
        `No component found for field type: ${field.type}. Defaulting to 'text'.`,
      );
      FieldComponent = editComponents["text"];
    }

    return (
      <FormField
        name={fieldName}
        control={control}
        render={({ field: rhfManagedFieldProps }) => (
          <FormItem data-field={fieldName}>
            {shouldShowFieldMeta && (
              <div className="flex items-center justify-between min-h-6 gap-x-2">
                <div className="flex items-center gap-x-2 min-w-0">
                  {field.label !== false && (
                    <FormLabel>{field.label || field.name}</FormLabel>
                  )}
                  <FieldTip field={field} />
                  {field.required && (
                    <Badge
                      variant="secondary"
                      className="text-muted-foreground"
                    >
                      <Asterisk className="-ml-1 -mr-0.5" />
                      {t("Required")}
                    </Badge>
                  )}
                  {hasExplicitReadonly(field) && (
                    <Badge
                      variant="secondary"
                      className="text-muted-foreground"
                    >
                      <Ban className="-ml-0.5" />
                      {t("Readonly")}
                    </Badge>
                  )}
                </div>
                {hasAiHelp && (
                  <AiHelpButton
                    name={fieldName}
                    field={field}
                    format="plain"
                    getText={() => String(rhfManagedFieldProps.value ?? "")}
                    apply={(text) => rhfManagedFieldProps.onChange(text)}
                    className="-my-1 shrink-0"
                  />
                )}
                {showLabelSlot && <div id={labelSlotId} className="shrink-0" />}
              </div>
            )}
            <FormControl>
              {(() => {
                const sharedProps = {
                  ...rhfManagedFieldProps,
                  field,
                };
                if (field.type === "rich-text") {
                  return (
                    <FieldComponent
                      {...sharedProps}
                      labelSlotId={showLabelSlot ? labelSlotId : undefined}
                      registerBeforeSubmitHook={registerBeforeSubmitHook}
                      onChangeRegistered={onChangeRegistered}
                    />
                  );
                }
                return <FieldComponent {...sharedProps} />;
              })()}
            </FormControl>
            {(field as any).rdw === "kenteken" && <RdwLookup fieldName={fieldName} />}
            <FormMessage />
          </FormItem>
        )}
      />
    );
  }
};

SingleField.displayName = "SingleField";
