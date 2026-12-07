"use client";

import { RdwFieldsContext } from "@/components/entry/rdw-lookup";
import {
  useState,
  useMemo,
  useEffect,
  useCallback,
  useRef,
} from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { initializeState, generateZodSchema, sanitizeObject } from "@/lib/schema";
import { Field } from "@/types/field";
import { cn } from "@/lib/utils";
import { Form, FormLabel } from "@/components/ui/form";
import { SlidersHorizontal } from "lucide-react";
import { toast } from "sonner";
import { t } from "@/lib/i18n";
import { BeforeSubmitHook, FieldWithReadonlyMeta, LANGUAGE_EVENT, Language, LanguageContext, RegisterBeforeSubmitHook, RenderFields, collectLanguages, isAdvancedField } from "./form/shared";
import { ListField } from "./form/list-field";
import { Fold, SingleField } from "./form/single-field";
import { PhoneRowsSection, phoneLayout } from "./form/phone-rows";
import { useIsPhone } from "@/hooks/use-phone";

export type EntryFormApi = {
  getValues: (name?: string) => unknown;
  setValue: (name: string, value: unknown) => void;
  /** Writes what is still in the text editors into the form (before moving blocks). */
  syncEditors: () => Promise<void>;
  /** Loads other values into the whole form (undo, redo, unsaved work from last time). */
  restore: (values: Record<string, unknown>) => void;
  /** After a save: the saved values become the form's starting point, so
   *  nothing is left to save (unless something was typed while saving). */
  markSaved: (saved: Record<string, unknown>) => void;
};

const EntryForm = ({
  fields,
  contentObject,
  onSubmit = () => {},
  filePath,
  onDirtyChange,
  onChangeRegistered,
  onValuesChange,
  formApiRef,
}: {
  fields: Field[];
  contentObject?: Record<string, unknown>;
  onSubmit: (values: Record<string, unknown>) => void;
  filePath?: React.ReactNode;
  onDirtyChange?: (isDirty: boolean) => void;
  onChangeRegistered?: () => void;
  onValuesChange?: (values: Record<string, unknown>) => void;
  /** Lets the page change values from outside the form (editing in the live preview). */
  formApiRef?: React.MutableRefObject<EntryFormApi | null>;
}) => {
  const zodSchema = useMemo(() => {
    return generateZodSchema(fields);
  }, [fields]);

  // Which language the texts are shown in (when the site has more than one).
  const languages: Language[] = useMemo(
    () => Array.from(collectLanguages(fields), ([code, label]) => ({ code, label })),
    [fields],
  );
  const [language, setLanguage] = useState<string | null>(null);
  useEffect(() => {
    if (languages.length < 2) return;
    let saved: string | null = null;
    try {
      saved = window.localStorage.getItem("webstudio:language");
    } catch {}
    setLanguage((current) => {
      const wanted = current ?? saved;
      return languages.some((item) => item.code === wanted) ? wanted : languages[0].code;
    });
  }, [languages]);
  const chooseLanguage = useCallback((code: string) => {
    setLanguage(code);
    try {
      window.localStorage.setItem("webstudio:language", code);
    } catch {}
  }, []);
  useEffect(() => {
    const onLanguage = (event: Event) => {
      const code = (event as CustomEvent<string>).detail;
      if (languages.some((item) => item.code === code)) setLanguage(code);
    };
    window.addEventListener(LANGUAGE_EVENT, onLanguage);
    return () => window.removeEventListener(LANGUAGE_EVENT, onLanguage);
  }, [languages]);

  const defaultValues = useMemo(() => {
    return initializeState(fields, sanitizeObject(contentObject));
  }, [fields, contentObject]);

  const form = useForm({
    resolver: zodSchema && zodResolver(zodSchema),
    defaultValues,
    reValidateMode: "onSubmit",
  });

  useEffect(() => {
    form.reset(defaultValues);
  }, [defaultValues, form]);

  useEffect(() => {
    onDirtyChange?.(form.formState.isDirty);
  }, [form.formState.isDirty, onDirtyChange]);

  // Report every change (used by the live preview).
  useEffect(() => {
    if (!onValuesChange) return;
    onValuesChange(form.getValues() as Record<string, unknown>);
    const subscription = form.watch((values) => {
      onValuesChange(values as Record<string, unknown>);
    });
    return () => subscription.unsubscribe();
  }, [form, onValuesChange, defaultValues]);

  // Phone: simple fields become one calm overview with a tool per field.
  const isPhone = useIsPhone();

  const beforeSubmitHooksRef = useRef<Map<string, BeforeSubmitHook>>(new Map());

  const registerBeforeSubmitHook = useCallback(
    (key: string, hook: BeforeSubmitHook) => {
      beforeSubmitHooksRef.current.set(key, hook);
      return () => {
        beforeSubmitHooksRef.current.delete(key);
      };
    },
    [],
  );

  useEffect(() => {
    if (!formApiRef) return;
    formApiRef.current = {
      getValues: (name) => (name ? form.getValues(name as any) : form.getValues()),
      setValue: (name, value) =>
        form.setValue(name as any, value as any, { shouldDirty: true, shouldTouch: true, shouldValidate: false }),
      syncEditors: async () => {
        for (const hook of Array.from(beforeSubmitHooksRef.current.values())) await hook();
      },
      restore: (values) => form.reset(values as any, { keepDefaultValues: true }),
      markSaved: (saved) => {
        if (JSON.stringify(form.getValues()) !== JSON.stringify(saved)) return;
        form.reset(saved as any, { keepValues: true });
      },
    };
    return () => {
      formApiRef.current = null;
    };
  }, [form, formApiRef]);

  const renderFields: RenderFields = useCallback(
    (
      fields: FieldWithReadonlyMeta[],
      parentName?: string,
      registerBeforeSubmitHook?: RegisterBeforeSubmitHook,
      runBeforeSubmitHooks?: () => Promise<void>,
      inheritedReadonly = false,
      keyPrefix?: string,
    ): React.ReactNode[] => {
      // Phone, top level: simple fields as rows in groups, the rest as before.
      if (isPhone && !parentName && !inheritedReadonly) {
        return phoneLayout(fields).map((part, index) =>
          part.kind === "rows" ? (
            <PhoneRowsSection
              key={`__rows.${part.section.title ?? index}`}
              section={part.section}
              sectionKey={part.section.title ?? String(index)}
            />
          ) : (
            renderOne(part.field)
          ),
        );
      }
      const main: React.ReactNode[] = [];
      const advanced: React.ReactNode[] = [];
      const advancedNames: string[] = [];
      fields.forEach((field) => {
        if (!field || field.hidden) return;
        const node = renderOne(field);
        const name = parentName ? `${parentName}.${field.name}` : field.name;
        // Only inside a block or item: a whole page is never put away.
        if (parentName && isAdvancedField(field)) {
          advanced.push(node);
          advancedNames.push(name);
        } else {
          main.push(node);
        }
      });
      if (advanced.length === 0) return main;
      if (main.length === 0) return advanced;
      return [
        ...main,
        <Fold
          key={`${keyPrefix ?? parentName}.__more`}
          title={t("More options")}
          icon={<SlidersHorizontal className="size-4 shrink-0" />}
          names={advancedNames}
          dashed
        >
          {advanced}
        </Fold>,
      ];

      function renderOne(field: FieldWithReadonlyMeta) {
        const effectiveField =
          inheritedReadonly && !field.readonly
            ? { ...field, readonly: true, __inheritedReadonly: true }
            : field;
        const currentFieldName = parentName
          ? `${parentName}.${effectiveField.name}`
          : effectiveField.name;
        const currentFieldKey = keyPrefix
          ? `${keyPrefix}.${effectiveField.name}`
          : currentFieldName;

        if (
          effectiveField.list === true ||
          (typeof effectiveField.list === "object" &&
            effectiveField.list !== null)
        ) {
          return (
            <ListField
              key={currentFieldKey}
              field={effectiveField}
              fieldName={currentFieldName}
              renderFields={renderFields}
              registerBeforeSubmitHook={registerBeforeSubmitHook}
              runBeforeSubmitHooks={runBeforeSubmitHooks}
            />
          );
        }
        return (
          <SingleField
            key={currentFieldKey}
            field={effectiveField}
            fieldName={currentFieldName}
            keyPrefix={currentFieldKey}
            renderFields={renderFields}
            registerBeforeSubmitHook={registerBeforeSubmitHook}
            onChangeRegistered={onChangeRegistered}
          />
        );
      }
    },
    [onChangeRegistered, isPhone],
  );

  const runBeforeValidationHooks = useCallback(async () => {
    const hooks = Array.from(beforeSubmitHooksRef.current.values());
    for (const hook of hooks) {
      await hook();
    }
  }, []);

  const handleSubmit = useCallback(
    async (values: Record<string, unknown>) => {
      const latestValues = form.getValues() as Record<string, unknown>;
      await onSubmit(latestValues);
    },
    [form, onSubmit],
  );

  const handleError = () => {
    toast.error(t("Please fix the errors before saving."), { duration: 5000 });
  };

  const handleFormSubmit = useCallback(
    async (event: React.FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      await runBeforeValidationHooks();
      await form.handleSubmit(handleSubmit, handleError)(event);
    },
    [form, handleSubmit, runBeforeValidationHooks],
  );

  return (
    <LanguageContext.Provider value={languages.length > 1 ? language ?? languages[0].code : null}>
    <RdwFieldsContext.Provider value={fields}>
    <Form {...form}>
      <form
        id="entry-form"
        onSubmit={handleFormSubmit}
        className="w-full max-w-screen-md mx-auto grid grid-cols-[minmax(0,1fr)] items-start gap-6"
      >
        {languages.length > 1 && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5" data-language-switch="">
            <span className="text-sm text-muted-foreground">{t("You are editing the texts in")}</span>
            <div role="radiogroup" aria-label={t("Language")} className="inline-flex rounded-lg bg-muted p-1">
              {languages.map((item) => {
                const selected = (language ?? languages[0].code) === item.code;
                return (
                  <button
                    key={item.code}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => chooseLanguage(item.code)}
                    className={cn(
                      "min-h-9 rounded-md px-3.5 text-sm font-medium transition-colors max-sm:min-h-10",
                      selected ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
          </div>
        )}
        {filePath && (
          <div className="space-y-2 overflow-hidden">
            <FormLabel>{t("Filename")}</FormLabel>
            {filePath}
          </div>
        )}
        {renderFields(fields, undefined, registerBeforeSubmitHook, runBeforeValidationHooks)}
      </form>
    </Form>
    </RdwFieldsContext.Provider>
    </LanguageContext.Provider>
  );
};

export { EntryForm };
