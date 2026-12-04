"use client";

/**
 * A `block` field: the client picks one of several block types for each item.
 */

import {
  useState,
  useMemo,
  forwardRef,
  useRef,
} from "react";
import { useFormContext, useWatch } from "react-hook-form";
import { initializeState } from "@/lib/schema";
import { Field } from "@/types/field";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { X, ChevronRight } from "lucide-react";
import { t } from "@/lib/i18n";
import { useUser } from "@/contexts/user-context";
import { useIsBuilderView } from "@/lib/client-view";
import { useConfig } from "@/contexts/config-context";
import { Thumbnail } from "@/components/thumbnail";
import { ItemHeaderActions, NestedFieldProps, NoItemHeaderActions, blockTypeName, getCollapsibleItemLabel, hasFieldPathError } from "./shared";
import { SingleField } from "./single-field";

// The first photo of a block or item, as a small picture in its header, so it
// is easy to recognise without reading.
export const HeaderThumb = ({ fields, fieldName }: { fields?: Field[]; fieldName: string }) => {
  const { control } = useFormContext();
  const value = useWatch({ control, name: fieldName });
  const { config } = useConfig();
  const thumb = useMemo(() => {
    if (!Array.isArray(fields) || !value || typeof value !== "object") return null;
    for (const sub of fields) {
      if (sub?.type !== "image" || sub.hidden) continue;
      const raw = (value as Record<string, unknown>)[sub.name];
      const path = Array.isArray(raw) ? raw[0] : raw;
      if (typeof path !== "string" || !path) continue;
      const media = (sub.options as any)?.media
        || (Array.isArray((config?.object as any)?.media) ? (config?.object as any).media[0]?.name : undefined);
      return media ? { path, media: String(media) } : null;
    }
    return null;
  }, [fields, value, config]);
  if (!thumb) return null;
  return <Thumbnail name={thumb.media} path={thumb.path} className="size-9 shrink-0 rounded-md" />;
};

export const BlocksField = forwardRef<HTMLDivElement, NestedFieldProps>(
  (props, ref) => {
    const { user } = useUser();
    const builderView = useIsBuilderView();
    const canManageRepo = builderView;
    const {
      field,
      fieldName,
      renderFields,
      registerBeforeSubmitHook,
      isOpen,
      onToggleOpen,
      index,
      keyPrefix,
    } = props;

    const isCollapsible = !!(
      field.list &&
      !(typeof field.list === "object" && field.list?.collapsible === false)
    );

    const {
      control,
      setValue,
      formState: { errors },
    } = useFormContext();

    const value = useWatch({ control, name: fieldName });
    const onChange = (val: Record<string, unknown> | null) => {
      setValue(fieldName, val, { shouldDirty: true });
    };

    const hasErrors = () => {
      return hasFieldPathError(errors, fieldName);
    };

    const { blocks = [] } = field;
    const blockKey = field.blockKey || "_block";
    const selectedBlockName = value?.[blockKey];
    // A block that may be used once (a hero) is not offered again while the
    // list already has it.
    const listName = field.list && typeof index === "number" ? fieldName.replace(/\.\d+$/, "") : fieldName;
    const siblings = useWatch({ control, name: listName });
    const choosableBlocks = useMemo(() => {
      if (!field.list || !Array.isArray(siblings)) return blocks;
      const used = new Set(
        siblings
          .filter((item: unknown, itemIndex: number) => itemIndex !== index && item && typeof item === "object")
          .map((item: Record<string, unknown>) => item[blockKey]),
      );
      return blocks.filter((block: Field) => !(block.once && used.has(block.name)));
    }, [blocks, blockKey, field.list, index, siblings]);
    const [isRemoveBlockDialogOpen, setIsRemoveBlockDialogOpen] =
      useState(false);
    const isReadonly = Boolean(field.readonly);

    const handleBlockSelect = (blockName: string) => {
      if (isReadonly) return;
      const selectedBlockDef = blocks.find((b: Field) => b.name === blockName);
      if (!selectedBlockDef) return;
      let initialState: Record<string, unknown> = { [blockKey]: blockName };
      if (selectedBlockDef.fields) {
        const choiceDefaults = initializeState(selectedBlockDef.fields, {});
        initialState = { ...initialState, ...choiceDefaults };
      }
      onChange(initialState);
    };

    const handleRemoveBlock = () => {
      if (isReadonly) return;
      onChange(null);
    };

    const selectedBlockDefinition = useMemo(() => {
      const definition = blocks.find(
        (b: Field) => b.name === selectedBlockName,
      );
      return definition;
    }, [blocks, selectedBlockName]);

    const typeName = selectedBlockDefinition
      ? canManageRepo
        ? String(selectedBlockDefinition.label || selectedBlockDefinition.name)
        : blockTypeName(selectedBlockDefinition)
      : "";
    const summary = getCollapsibleItemLabel(field, value, index).trim();
    // A block without a title of its own is called after its kind.
    const itemLabel = summary && !/^(Item|Onderdeel)( #?\d+)?$/.test(summary) ? summary : typeName;

    const headerRef = useRef<HTMLElement>(null);
    const toggle = () => {
      const opening = !isOpen;
      onToggleOpen?.();
      // Other blocks close when this one opens; keep this one's header in view.
      if (opening) {
        setTimeout(() => headerRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }), 60);
      }
    };

    return (
      <div className="space-y-3" ref={ref as React.Ref<HTMLDivElement>}>
        {!selectedBlockDefinition ? (
          <div className="rounded-lg border p-4 space-y-4">
            <div className="text-sm">Choose content block:</div>
            <div className="flex flex-wrap gap-2">
              {choosableBlocks.map((blockDef: Field) => (
                <Button
                  key={blockDef.name}
                  type="button"
                  variant="outline"
                  size="sm"
                  className="gap-x-2"
                  onClick={() => handleBlockSelect(blockDef.name)}
                  disabled={isReadonly}
                >
                  {blockDef.label || blockDef.name}
                </Button>
              ))}
            </div>
          </div>
        ) : (
          <div className="border rounded-lg">
            <header
              ref={headerRef}
              className={cn(
                "flex items-center gap-x-2.5 px-3 min-h-14 py-2 text-base sm:text-sm font-medium transition-colors rounded-t-lg",
                isOpen ? "bg-muted/60" : "rounded-b-lg",
                isCollapsible ? "cursor-pointer hover:bg-muted" : "",
              )}
              onClick={isCollapsible ? toggle : undefined}
            >
              {isCollapsible && (
                <>
                  <ChevronRight
                    className={cn(
                      "size-4 transition-transform shrink-0 text-muted-foreground",
                      isOpen ? "rotate-90" : "",
                    )}
                  />
                  <HeaderThumb fields={selectedBlockDefinition.fields} fieldName={fieldName} />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span
                      className={cn(
                        "truncate",
                        hasErrors() ? "text-destructive" : "",
                      )}
                    >
                      {itemLabel}
                    </span>
                    {/* The kind of block goes under the title, so the title
                        itself gets the whole width. */}
                    {!canManageRepo && itemLabel !== typeName && (
                      <span className="truncate text-xs font-normal text-muted-foreground">
                        {typeName}
                      </span>
                    )}
                  </span>
                </>
              )}
              <Badge
                className={cn(
                  "text-muted-foreground ml-auto -mr-2 min-w-0 max-w-[55%] shrink",
                  !canManageRepo && isCollapsible && "hidden",
                )}
                variant="outline"
              >
                <span className="truncate">
                  {selectedBlockDefinition.label || selectedBlockDefinition.name}
                </span>

                {/* Clients remove a block with the bin next to it; this cross
                    (empty the block and pick another type) is only for builders. */}
                {!isReadonly && canManageRepo && (
                  <Tooltip>
                    <AlertDialog
                      open={isRemoveBlockDialogOpen}
                      onOpenChange={setIsRemoveBlockDialogOpen}
                    >
                      <TooltipTrigger asChild>
                        <AlertDialogTrigger asChild>
                          <button
                            type="button"
                            onClick={(event) => {
                              event.stopPropagation();
                              setIsRemoveBlockDialogOpen(true);
                            }}
                            className="text-muted-foreground hover:text-foreground -my-0.5 -mx-2 px-2 transition-colors"
                          >
                            <X className="size-3" />
                          </button>
                        </AlertDialogTrigger>
                      </TooltipTrigger>
                      <AlertDialogContent
                        onClick={(event) => event.stopPropagation()}
                      >
                        <AlertDialogHeader>
                          <AlertDialogTitle>
                            {t("Remove this block?")}
                          </AlertDialogTitle>
                          <AlertDialogDescription>
                            {t("This action cannot be undone.")}
                          </AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter>
                          <AlertDialogCancel>{t("Cancel")}</AlertDialogCancel>
                          <AlertDialogAction
                            onClick={() => {
                              handleRemoveBlock();
                              setIsRemoveBlockDialogOpen(false);
                            }}
                          >
                            {t("Remove")}
                          </AlertDialogAction>
                        </AlertDialogFooter>
                      </AlertDialogContent>
                    </AlertDialog>
                    <TooltipContent>{t("Remove block")}</TooltipContent>
                  </Tooltip>
                )}
              </Badge>
              <ItemHeaderActions />
            </header>
            <div
              className={cn("p-3 sm:p-4 grid gap-6 border-t", isOpen ? "" : "hidden")}
            >
              <NoItemHeaderActions>
              {selectedBlockDefinition.type === "object" ? (
                (() => {
                  const renderedElements = renderFields(
                    selectedBlockDefinition.fields || [],
                    fieldName,
                    registerBeforeSubmitHook,
                    undefined,
                    isReadonly,
                    keyPrefix,
                  );
                  return renderedElements;
                })()
              ) : (
                <SingleField
                  field={
                    isReadonly
                      ? {
                          ...selectedBlockDefinition,
                          readonly: true,
                          __inheritedReadonly: true,
                        }
                      : selectedBlockDefinition
                  }
                  fieldName={fieldName}
                  keyPrefix={keyPrefix}
                  renderFields={renderFields}
                  registerBeforeSubmitHook={registerBeforeSubmitHook}
                  showLabel={false}
                />
              )}
              </NoItemHeaderActions>
            </div>
          </div>
        )}
      </div>
    );
  },
);

BlocksField.displayName = "BlocksField";
