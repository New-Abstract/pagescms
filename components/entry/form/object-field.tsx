"use client";

/**
 * An `object` field: a group of sub-fields, folded into a card.
 */

import { forwardRef, useRef } from "react";
import { useFormContext, useWatch } from "react-hook-form";
import { cn } from "@/lib/utils";
import { ChevronRight } from "lucide-react";
import { t } from "@/lib/i18n";
import { FieldWithReadonlyMeta, ItemHeaderActions, NestedFieldProps, NoItemHeaderActions, getCollapsibleItemLabel, hasCollapsibleSummary, hasFieldPathError } from "./shared";
import { HeaderThumb } from "./blocks-field";

const ObjectFieldSummaryLabel = ({
  field,
  fieldName,
  index,
}: {
  field: FieldWithReadonlyMeta;
  fieldName: string;
  index?: number;
}) => {
  const { control } = useFormContext();
  const fieldValues = useWatch({ control, name: fieldName });
  return <>{getCollapsibleItemLabel(field, fieldValues, index)}</>;
};

export const ObjectField = forwardRef<HTMLDivElement, NestedFieldProps>(
  (props, ref) => {
    const {
      field,
      fieldName,
      renderFields,
      registerBeforeSubmitHook,
      isOpen = true,
      onToggleOpen = () => {},
      index,
      keyPrefix,
    } = props;

    const isCollapsible = !!(
      field.list &&
      !(typeof field.list === "object" && field.list?.collapsible === false)
    );

    const {
      formState: { errors },
    } = useFormContext();

    const hasErrors = () => {
      return hasFieldPathError(errors, fieldName);
    };

    const itemLabel = hasCollapsibleSummary(field) ? (
      <ObjectFieldSummaryLabel
        field={field}
        fieldName={fieldName}
        index={index}
      />
    ) : (
      (index !== undefined ? t("Item #{number}", { number: index + 1 }) : t("Item"))
    );

    const headerRef = useRef<HTMLElement>(null);
    const toggle = () => {
      const opening = !isOpen;
      onToggleOpen();
      if (opening) {
        setTimeout(() => headerRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }), 60);
      }
    };

    return (
      // A group that does not fold (a button: its text and where it goes) is
      // only a line on the left, not another box inside the box.
      <div className={isCollapsible ? "border rounded-lg" : "border-l-2 border-border"}>
        {isCollapsible && (
          <header
            ref={headerRef}
            className={cn(
              "flex items-center gap-x-2.5 rounded-t-lg pl-3 pr-1 min-h-12 py-1.5 text-base sm:text-sm font-medium hover:bg-muted transition-colors cursor-pointer",
              isOpen ? "bg-muted/60" : "rounded-b-lg",
            )}
            onClick={toggle}
          >
            <ChevronRight
              className={cn(
                "size-4 shrink-0 transition-transform text-muted-foreground",
                isOpen ? "rotate-90" : "",
              )}
            />
            <HeaderThumb fields={field.fields} fieldName={fieldName} />
            <span className={cn("min-w-0 flex-1 truncate", hasErrors() ? "text-destructive" : "")}>
              {itemLabel}
            </span>
            <ItemHeaderActions />
          </header>
        )}
        <div
          className={cn(
            "grid",
            isCollapsible ? "border-t p-3 sm:p-4 gap-6" : "pl-4 py-1 gap-5",
            isOpen ? "" : "hidden",
          )}
        >
          <NoItemHeaderActions>
            {renderFields(
              field.fields || [],
              fieldName,
              registerBeforeSubmitHook,
              undefined,
              Boolean(field.readonly),
              keyPrefix,
            )}
          </NoItemHeaderActions>
        </div>
      </div>
    );
  },
);

ObjectField.displayName = "ObjectField";
