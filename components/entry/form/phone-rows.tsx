"use client";

/**
 * Webstudio phone: the simple fields of an item (or of fixed details) as one
 * calm overview, like the Settings app of a phone. Label on the left, what is
 * filled in now on the right, grouped under a heading (`group:` in .pages.yml).
 * Tapping a row opens the right tool at the bottom of the screen:
 *
 * - short text: a big box with the right keyboard (phone, e-mail, web address)
 * - long text: a big box
 * - number: the number keyboard, with the unit (km, pk, €) next to it
 * - a choice of up to 8: big buttons; more: a list with a search box
 * - several choices: a list to tick off
 * - date: a big calendar with Vandaag / Morgen
 * - yes/no: a switch right in the row
 *
 * Only on a phone; the computer keeps the normal form. Nothing goes online
 * until Opslaan / Zet online, as before.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { useController, useFormContext } from "react-hook-form";
import { addDays, addMonths, format, getDay, isValid, parse, startOfMonth, getDaysInMonth, isSameDay } from "date-fns";
import { nl } from "date-fns/locale";
import { Check, ChevronLeft, ChevronRight, Search } from "lucide-react";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { FieldTip } from "@/components/entry/field-tip";
import { cn } from "@/lib/utils";
import { t } from "@/lib/i18n";
import { FieldWithReadonlyMeta, hasFieldPathError, isLanguageObject } from "./shared";

const ROW_TYPES = new Set(["string", "text", "number", "select", "date", "boolean"]);
/** Up to this many choices are big buttons; more get a list with a search box. */
const BUTTON_CHOICES = 8;

/** A field that is shown as a row in the phone overview. */
export const isPhoneRowField = (field: FieldWithReadonlyMeta | undefined | null) => {
  if (!field || field.hidden || field.list) return false;
  if (!ROW_TYPES.has(field.type as string)) return false;
  if (isLanguageObject(field)) return false;
  // The plate keeps its box with the "Opzoeken" button (RDW).
  if ((field as any).rdw === "kenteken") return false;
  if ((field.options as any)?.phone_row === false) return false;
  return true;
};

type Option = { value: string; label: string };

const optionsOf = (field: FieldWithReadonlyMeta): Option[] =>
  Array.isArray(field.options?.values)
    ? (field.options!.values as any[]).map((option) =>
        typeof option === "object" && option !== null
          ? { value: String(option.value ?? option.name ?? ""), label: String(option.label ?? option.value ?? option.name ?? "") }
          : { value: String(option), label: String(option) },
      )
    : [];

const isMoney = (unit?: string) => Boolean(unit && /^[€$£]$/.test(unit));

const formatNumber = (value: unknown, unit?: string, plain = false) => {
  if (value === "" || value === null || value === undefined) return "";
  const amount = Number(value);
  // A year (bouwjaar 2021) gets no dot; amounts do (48.000 km, € 24.950).
  const text = !Number.isFinite(amount) ? String(value) : plain ? String(amount).replace(".", ",") : amount.toLocaleString("nl-NL");
  if (!unit) return text;
  return isMoney(unit) ? `${unit} ${text}` : `${text} ${unit}`;
};

const isYear = (field: FieldWithReadonlyMeta) =>
  !(field as any).unit && /jaar|year/i.test(`${field.name} ${typeof field.label === "string" ? field.label : ""}`);

const DATE_FORMAT = "yyyy-MM-dd";
const DATETIME_FORMAT = "yyyy-MM-dd'T'HH:mm";

const parseDate = (value: unknown, withTime: boolean) => {
  if (!value || typeof value !== "string") return null;
  const date = parse(value, withTime ? DATETIME_FORMAT : DATE_FORMAT, new Date());
  return isValid(date) ? date : null;
};

/** What the row shows on the right. Empty = "". */
const summary = (field: FieldWithReadonlyMeta, value: unknown): string => {
  switch (field.type) {
    case "number":
      return formatNumber(value, (field as any).unit, isYear(field));
    case "select": {
      const options = optionsOf(field);
      const labelOf = (item: unknown) => options.find((option) => option.value === String(item))?.label ?? String(item);
      if (Array.isArray(value)) {
        const labels = value.filter((item) => item !== "" && item != null).map(labelOf);
        if (labels.length <= 2) return labels.join(", ");
        return `${labels.slice(0, 2).join(", ")} +${labels.length - 2}`;
      }
      return value === "" || value == null ? "" : labelOf(value);
    }
    case "date": {
      const withTime = Boolean(field.options?.time);
      const date = parseDate(value, withTime);
      if (!date) return "";
      return format(date, withTime ? "d MMM yyyy, HH:mm" : "d MMMM yyyy", { locale: nl });
    }
    default:
      return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : value == null ? "" : String(value);
  }
};

/** The right keyboard for a short text, guessed from its name. */
const keyboardFor = (field: FieldWithReadonlyMeta) => {
  const name = `${field.name} ${typeof field.label === "string" ? field.label : ""}`.toLowerCase();
  if (/telefoon|phone|mobiel|whatsapp|\btel\b|gsm/.test(name)) return { type: "tel", inputMode: "tel" as const, autoCapitalize: "none" };
  if (/e-?mail/.test(name)) return { type: "email", inputMode: "email" as const, autoCapitalize: "none" };
  if (/\burl\b|website|webadres|\blink\b|instagram|facebook/.test(name)) return { type: "url", inputMode: "url" as const, autoCapitalize: "none" };
  return { type: "text", inputMode: "text" as const, autoCapitalize: "sentences" };
};

// ————————————————————————————————————————————————————————————————
// The overview

type Section = { title: string | null; fields: FieldWithReadonlyMeta[] };

/**
 * Splits the top-level fields into what is shown as rows (in groups) and what
 * keeps its own editor (photos, page blocks, long formatted texts). Grouped
 * rows gather under their heading where the group first appears; rows without
 * a group stay where they are.
 */
export const phoneLayout = (fields: FieldWithReadonlyMeta[]) => {
  const out: Array<{ kind: "rows"; section: Section } | { kind: "field"; field: FieldWithReadonlyMeta }> = [];
  const groups = new Map<string, Section>();
  fields.forEach((field) => {
    if (!field || field.hidden) return;
    if (!isPhoneRowField(field)) {
      out.push({ kind: "field", field });
      return;
    }
    const group = typeof (field as any).group === "string" && (field as any).group.trim() ? (field as any).group.trim() : null;
    if (group) {
      const known = groups.get(group);
      if (known) {
        known.fields.push(field);
      } else {
        const section = { title: group, fields: [field] };
        groups.set(group, section);
        out.push({ kind: "rows", section });
      }
      return;
    }
    const last = out[out.length - 1];
    if (last?.kind === "rows" && last.section.title === null) last.section.fields.push(field);
    else out.push({ kind: "rows", section: { title: null, fields: [field] } });
  });
  return out;
};

export function PhoneRowsSection({ section, sectionKey }: { section: Section; sectionKey: string }) {
  return (
    <section className="grid gap-1.5" data-phone-rows={sectionKey}>
      {section.title && (
        <h3 className="px-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{section.title}</h3>
      )}
      <div className="divide-y overflow-hidden rounded-xl border bg-background">
        {section.fields.map((field) => (
          <PhoneRow key={field.name} field={field} name={field.name} />
        ))}
      </div>
    </section>
  );
}

function PhoneRow({ field, name }: { field: FieldWithReadonlyMeta; name: string }) {
  const { control, formState: { errors } } = useFormContext();
  const { field: controller, fieldState } = useController({ name, control });
  const [open, setOpen] = useState(false);
  const label = (typeof field.label === "string" && field.label) || field.name;
  const readonly = Boolean(field.readonly);
  const text = summary(field, controller.value);
  const hasError = hasFieldPathError(errors, name);
  const error = fieldState.error?.message;

  if (field.type === "boolean") {
    const checked = Boolean(controller.value);
    return (
      <div data-field={name} data-phone-row="" className="flex min-h-14 items-center gap-3 px-4">
        <label htmlFor={`row-${name}`} className="flex min-w-0 flex-1 items-center gap-2 text-base">
          <span className="truncate">{label}</span>
          <FieldTip field={field} />
        </label>
        <Switch
          id={`row-${name}`}
          name={name}
          checked={checked}
          disabled={readonly}
          onCheckedChange={(next) => controller.onChange(next)}
          className="scale-125"
        />
      </div>
    );
  }

  const empty = text === "";
  return (
    <div data-field={name} data-phone-row="">
      <button
        type="button"
        disabled={readonly}
        onClick={() => setOpen(true)}
        className="flex min-h-14 w-full items-center gap-3 px-4 py-2 text-left text-base active:bg-muted disabled:opacity-100"
      >
        <span className={cn("min-w-0 flex-1", hasError && "text-destructive")}>{label}</span>
        <span
          className={cn(
            "max-w-[50%] shrink-0 truncate text-right",
            empty ? (field.required ? "font-medium text-amber-600" : "text-muted-foreground") : "font-medium",
          )}
        >
          {empty ? (readonly ? "–" : t("Fill in")) : text}
        </span>
        {!readonly && <ChevronRight className="size-5 shrink-0 text-muted-foreground" />}
      </button>
      {error && <p className="px-4 pb-2 text-sm text-destructive">{t(error)}</p>}
      {open && (
        <PhoneFieldSheet
          field={field}
          label={label}
          value={controller.value}
          onClose={() => setOpen(false)}
          onDone={(next) => {
            controller.onChange(next);
            setOpen(false);
          }}
        />
      )}
    </div>
  );
}

// ————————————————————————————————————————————————————————————————
// The sheet with the right tool

function PhoneFieldSheet({
  field,
  label,
  value,
  onClose,
  onDone,
}: {
  field: FieldWithReadonlyMeta;
  label: string;
  value: unknown;
  onClose: () => void;
  onDone: (value: unknown) => void;
}) {
  const [draft, setDraft] = useState<unknown>(value ?? (field.options?.multiple ? [] : ""));
  const multiple = field.type === "select" && Boolean(field.options?.multiple);
  // One tap is enough for a single choice from a few big buttons.
  const pick = (next: unknown) => onDone(next);
  const description = typeof field.description === "string" ? field.description : null;

  let body: React.ReactNode;
  if (field.type === "select" && multiple) {
    body = <CheckList field={field} value={Array.isArray(draft) ? draft.map(String) : []} onChange={setDraft} />;
  } else if (field.type === "select") {
    body = <ChoiceList field={field} value={draft == null ? "" : String(draft)} onPick={pick} />;
  } else if (field.type === "date" && !field.options?.time) {
    body = <BigCalendar field={field} value={typeof draft === "string" ? draft : ""} onChange={setDraft} onPick={pick} />;
  } else if (field.type === "date") {
    body = (
      <input
        type="datetime-local"
        value={typeof draft === "string" ? draft : ""}
        onChange={(event) => setDraft(event.target.value)}
        className="h-14 w-full rounded-xl border bg-background px-4 text-lg"
      />
    );
  } else if (field.type === "number") {
    body = <NumberBox field={field} value={draft} onChange={setDraft} onEnter={() => onDone(draft)} />;
  } else {
    body = <TextBox field={field} value={typeof draft === "string" ? draft : draft == null ? "" : String(draft)} onChange={setDraft} onEnter={() => onDone(draft)} />;
  }

  return (
    <Sheet open onOpenChange={(next) => { if (!next) onClose(); }}>
      <SheetContent side="bottom" className="max-h-[92dvh] gap-0 rounded-t-3xl p-0 [&>button]:hidden" data-phone-sheet="">
        <SheetHeader className="flex-row items-center justify-between gap-2 border-b px-3 py-2">
          <Button type="button" variant="ghost" className="h-11 px-3 text-base" onClick={onClose}>
            {t("Cancel")}
          </Button>
          <SheetTitle className="min-w-0 truncate text-center text-base">{label}</SheetTitle>
          <Button type="button" className="h-11 px-5 text-base font-semibold" onClick={() => onDone(draft)}>
            {t("Done")}
          </Button>
        </SheetHeader>
        <SheetDescription className={description ? "px-4 pt-3 text-sm" : "sr-only"}>
          {description || t("Change it and tap Done.")}
        </SheetDescription>
        <div className="overflow-y-auto overflow-x-hidden p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">{body}</div>
      </SheetContent>
    </Sheet>
  );
}

function useAutoFocus<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const box = ref.current as unknown as HTMLInputElement | null;
      if (!box) return;
      box.focus();
      try {
        box.setSelectionRange?.(box.value.length, box.value.length);
      } catch {}
    }, 250);
    return () => window.clearTimeout(timer);
  }, []);
  return ref;
}

function TextBox({
  field,
  value,
  onChange,
  onEnter,
}: {
  field: FieldWithReadonlyMeta;
  value: string;
  onChange: (value: string) => void;
  onEnter: () => void;
}) {
  const long = field.type === "text";
  const keyboard = keyboardFor(field);
  const inputRef = useAutoFocus<HTMLInputElement>();
  const areaRef = useAutoFocus<HTMLTextAreaElement>();
  const placeholder = typeof field.options?.placeholder === "string" ? field.options.placeholder : undefined;
  if (long) {
    return (
      <textarea
        ref={areaRef}
        value={value}
        rows={7}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
        className="w-full resize-none rounded-xl border bg-background p-4 text-lg leading-relaxed outline-none focus:ring-2 focus:ring-ring"
      />
    );
  }
  return (
    <input
      ref={inputRef}
      type={keyboard.type}
      inputMode={keyboard.inputMode}
      autoCapitalize={keyboard.autoCapitalize}
      autoCorrect={keyboard.type === "text" ? "on" : "off"}
      enterKeyHint="done"
      value={value}
      placeholder={placeholder}
      onChange={(event) => onChange(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          onEnter();
        }
      }}
      className="h-14 w-full rounded-xl border bg-background px-4 text-lg outline-none focus:ring-2 focus:ring-ring"
    />
  );
}

function NumberBox({
  field,
  value,
  onChange,
  onEnter,
}: {
  field: FieldWithReadonlyMeta;
  value: unknown;
  onChange: (value: string) => void;
  onEnter: () => void;
}) {
  const unit = (field as any).unit as string | undefined;
  const ref = useAutoFocus<HTMLInputElement>();
  const whole = field.options?.step === undefined || Number.isInteger(Number(field.options?.step));
  const shown = value === null || value === undefined ? "" : String(value).replace(".", ",");
  const min = typeof field.options?.min === "number" ? field.options.min : undefined;
  const max = typeof field.options?.max === "number" ? field.options.max : undefined;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-2">
      <div className="flex h-16 min-w-0 items-center gap-3 rounded-xl border bg-background px-4 focus-within:ring-2 focus-within:ring-ring">
        {isMoney(unit) && <span className="text-2xl text-muted-foreground">{unit}</span>}
        <input
          ref={ref}
          type="text"
          inputMode={whole ? "numeric" : "decimal"}
          enterKeyHint="done"
          value={shown}
          onChange={(event) => {
            // Only digits (and one comma for decimals); stored with a dot.
            let next = event.target.value.replace(/[^\d,.-]/g, "").replace(/\./g, "");
            if (whole) next = next.replace(/,/g, "");
            onChange(next.replace(",", "."));
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              onEnter();
            }
          }}
          className="w-0 min-w-0 flex-1 bg-transparent text-3xl font-semibold tabular-nums outline-none"
        />
        {unit && !isMoney(unit) && <span className="text-2xl text-muted-foreground">{unit}</span>}
      </div>
      {(min !== undefined || max !== undefined) && (
        <p className="px-1 text-sm text-muted-foreground">
          {min !== undefined && max !== undefined
            ? t("Between {min} and {max}", { min: formatNumber(min), max: formatNumber(max) })
            : min !== undefined
              ? t("At least {min}", { min: formatNumber(min) })
              : t("At most {max}", { max: formatNumber(max) })}
        </p>
      )}
    </div>
  );
}

function SearchBox({ query, onChange }: { query: string; onChange: (value: string) => void }) {
  return (
    <label className="flex h-12 items-center gap-2 rounded-xl border bg-background px-3">
      <Search className="size-5 text-muted-foreground" />
      <input
        type="search"
        value={query}
        placeholder={t("Search")}
        onChange={(event) => onChange(event.target.value)}
        className="w-0 min-w-0 flex-1 bg-transparent text-base outline-none"
      />
    </label>
  );
}

function ChoiceList({
  field,
  value,
  onPick,
}: {
  field: FieldWithReadonlyMeta;
  value: string;
  onPick: (value: string) => void;
}) {
  const options = useMemo(() => optionsOf(field), [field]);
  const [query, setQuery] = useState("");
  const clear = !field.required && value !== "" && (
    <button type="button" onClick={() => onPick("")} className="h-12 w-full rounded-xl text-base text-muted-foreground active:bg-muted">
      {t("Choose nothing")}
    </button>
  );

  if (options.length <= BUTTON_CHOICES) {
    return (
      <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
        <div className="grid grid-cols-2 gap-2.5" role="radiogroup">
          {options.map((option) => {
            const selected = option.value === value;
            return (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => onPick(option.value)}
                className={cn(
                  "min-h-14 rounded-xl border px-3 py-2 text-base font-semibold transition-colors",
                  selected ? "border-foreground bg-foreground text-background" : "bg-background active:bg-muted",
                )}
              >
                {option.label}
              </button>
            );
          })}
        </div>
        {clear}
      </div>
    );
  }

  const shown = options.filter((option) => option.label.toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <SearchBox query={query} onChange={setQuery} />
      <div className="divide-y rounded-xl border" role="radiogroup">
        {shown.map((option) => {
          const selected = option.value === value;
          return (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => onPick(option.value)}
              className="flex min-h-14 w-full items-center gap-3 px-4 text-left text-base active:bg-muted"
            >
              <span className={cn("flex-1", selected && "font-semibold")}>{option.label}</span>
              {selected && <Check className="size-5 text-primary" />}
            </button>
          );
        })}
        {shown.length === 0 && <p className="px-4 py-4 text-base text-muted-foreground">{t("Nothing found.")}</p>}
      </div>
      {clear}
    </div>
  );
}

function CheckList({
  field,
  value,
  onChange,
}: {
  field: FieldWithReadonlyMeta;
  value: string[];
  onChange: (value: string[]) => void;
}) {
  const options = useMemo(() => optionsOf(field), [field]);
  const [query, setQuery] = useState("");
  const shown = options.filter((option) => option.label.toLowerCase().includes(query.trim().toLowerCase()));
  const toggle = (option: string) =>
    onChange(value.includes(option) ? value.filter((item) => item !== option) : [...value, option]);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
      {options.length > BUTTON_CHOICES && <SearchBox query={query} onChange={setQuery} />}
      <div className="divide-y rounded-xl border">
        {shown.map((option) => {
          const checked = value.includes(option.value);
          return (
            <button
              key={option.value}
              type="button"
              role="checkbox"
              aria-checked={checked}
              onClick={() => toggle(option.value)}
              className="flex min-h-14 w-full items-center gap-3 px-4 text-left text-base active:bg-muted"
            >
              <span
                className={cn(
                  "flex size-7 shrink-0 items-center justify-center rounded-md border-2",
                  checked ? "border-primary bg-primary text-primary-foreground" : "border-muted-foreground/40",
                )}
              >
                {checked && <Check className="size-5" strokeWidth={3} />}
              </span>
              <span className="flex-1">{option.label}</span>
            </button>
          );
        })}
        {shown.length === 0 && <p className="px-4 py-4 text-base text-muted-foreground">{t("Nothing found.")}</p>}
      </div>
    </div>
  );
}

const WEEKDAYS = ["ma", "di", "wo", "do", "vr", "za", "zo"];

function BigCalendar({
  field,
  value,
  onChange,
  onPick,
}: {
  field: FieldWithReadonlyMeta;
  value: string;
  onChange: (value: string) => void;
  onPick: (value: string) => void;
}) {
  const selected = parseDate(value, false);
  const today = new Date();
  const [month, setMonth] = useState(() => startOfMonth(selected ?? today));
  const min = parseDate(field.options?.min, false);
  const max = parseDate(field.options?.max, false);
  // Monday first.
  const lead = (getDay(month) + 6) % 7;
  const days = getDaysInMonth(month);
  const cells: Array<Date | null> = [
    ...Array.from({ length: lead }, () => null),
    ...Array.from({ length: days }, (_, index) => addDays(month, index)),
  ];
  const allowed = (date: Date) =>
    (!min || format(date, DATE_FORMAT) >= format(min, DATE_FORMAT)) &&
    (!max || format(date, DATE_FORMAT) <= format(max, DATE_FORMAT));
  const choose = (date: Date) => onPick(format(date, DATE_FORMAT));

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <div className="grid grid-cols-3 gap-2">
        {[
          { label: t("Today"), date: today },
          { label: t("Tomorrow"), date: addDays(today, 1) },
        ].map((quick) => (
          <button
            key={quick.label}
            type="button"
            disabled={!allowed(quick.date)}
            onClick={() => choose(quick.date)}
            className="min-h-12 rounded-xl border bg-background text-base font-medium active:bg-muted disabled:opacity-40"
          >
            {quick.label}
          </button>
        ))}
        <button
          type="button"
          disabled={!value}
          onClick={() => onChange("")}
          className="min-h-12 rounded-xl border bg-background text-base text-muted-foreground active:bg-muted disabled:opacity-40"
        >
          {t("Empty")}
        </button>
      </div>
      <div className="flex items-center justify-between">
        <button
          type="button"
          aria-label={t("Previous month")}
          onClick={() => setMonth(addMonths(month, -1))}
          className="flex size-12 items-center justify-center rounded-full active:bg-muted"
        >
          <ChevronLeft className="size-6" />
        </button>
        <span className="text-lg font-semibold first-letter:uppercase">{format(month, "MMMM yyyy", { locale: nl })}</span>
        <button
          type="button"
          aria-label={t("Next month")}
          onClick={() => setMonth(addMonths(month, 1))}
          className="flex size-12 items-center justify-center rounded-full active:bg-muted"
        >
          <ChevronRight className="size-6" />
        </button>
      </div>
      <div className="grid grid-cols-7 gap-1 text-center">
        {WEEKDAYS.map((day) => (
          <span key={day} className="pb-1 text-sm text-muted-foreground">{day}</span>
        ))}
        {cells.map((date, index) =>
          date ? (
            <button
              key={index}
              type="button"
              disabled={!allowed(date)}
              aria-pressed={selected ? isSameDay(date, selected) : false}
              onClick={() => choose(date)}
              className={cn(
                "mx-auto flex size-11 items-center justify-center rounded-full text-base tabular-nums disabled:opacity-30",
                selected && isSameDay(date, selected)
                  ? "bg-primary font-semibold text-primary-foreground"
                  : isSameDay(date, today)
                    ? "font-semibold text-primary active:bg-muted"
                    : "active:bg-muted",
              )}
            >
              {date.getDate()}
            </button>
          ) : (
            <span key={index} />
          ),
        )}
      </div>
    </div>
  );
}
