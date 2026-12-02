"use client";

/**
 * Webstudio phone: a list as cards. The quick work happens right here:
 * status buttons (Te koop / Gereserveerd / Verkocht), switches like "Op de
 * homepage", and removing an item once it has the last status (sold, gone).
 * Tap the card for everything else.
 */

import { useMemo, useState } from "react";
import Link from "next/link";
import { useSWRConfig } from "swr";
import { toast } from "sonner";
import { ChevronRight, Search, Trash2 } from "lucide-react";
import { useConfig } from "@/contexts/config-context";
import { Thumbnail } from "@/components/thumbnail";
import { Switch } from "@/components/ui/switch";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { announceSaved } from "@/components/repo/publish-bar";
import { isConceptBranch } from "@/lib/concept";
import { getListFieldsForPhone, selectOptions } from "@/lib/mobile-setup";
import { safeAccess } from "@/lib/schema";
import { requireApiSuccess } from "@/lib/api-client";
import { cn } from "@/lib/utils";
import { t } from "@/lib/i18n";

type Entry = { type?: string; name: string; path: string; sha?: string; fields?: Record<string, any> };

const plain = (value: unknown): string => {
  if (value == null || value === "") return "";
  if (Array.isArray(value)) return value.map(plain).filter(Boolean).join(", ");
  if (typeof value === "object") return "";
  if (typeof value === "boolean") return "";
  return String(value).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
};

export function MobileList({
  name,
  schema,
  entries,
  primaryField,
  viewPaths,
  canDelete,
  className,
}: {
  name: string;
  schema: any;
  entries: Entry[];
  primaryField: string;
  viewPaths: string[];
  canDelete: boolean;
  className?: string;
}) {
  const { config } = useConfig();
  const { mutate } = useSWRConfig();
  if (!config) throw new Error("Configuration not found.");
  const base = `/${config.owner}/${config.repo}/${encodeURIComponent(config.branch)}`;
  const api = `/api/${config.owner}/${config.repo}/${encodeURIComponent(config.branch)}`;

  const { status, switches, image } = useMemo(() => getListFieldsForPhone(schema), [schema]);
  const options = useMemo(() => (status ? selectOptions(status) : []), [status]);
  const lastOption = options.length > 1 ? options[options.length - 1] : null;
  const mediaName = image?.options?.media || config.object?.media?.[0]?.name;

  // Local changes on top of what the server sent, until the list reloads.
  const [overrides, setOverrides] = useState<Record<string, Record<string, any>>>({});
  const [removed, setRemoved] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState("");
  const [showLast, setShowLast] = useState(false);
  const [deleting, setDeleting] = useState<Entry | null>(null);

  const items = useMemo(
    () => entries
      .filter((entry) => entry.type !== "dir" && !removed.has(entry.path))
      .map((entry) => ({ ...entry, fields: { ...(entry.fields ?? {}), ...(overrides[entry.path] ?? {}) } })),
    [entries, overrides, removed],
  );

  const valueOf = (entry: Entry, path: string): any => safeAccess(entry.fields ?? {}, path);
  const titleOf = (entry: Entry) => plain(valueOf(entry, primaryField)) || entry.name.replace(/\.[^.]+$/, "");
  const statusOf = (entry: Entry) => (status ? String(valueOf(entry, status.name) ?? "") : "");
  const isLast = (entry: Entry) => Boolean(lastOption && statusOf(entry) === lastOption.value);

  const lastCount = items.filter(isLast).length;
  const shown = items
    .filter((entry) => (lastOption ? isLast(entry) === showLast : true))
    .filter((entry) => !query || titleOf(entry).toLowerCase().includes(query.toLowerCase()));

  const subtitleOf = (entry: Entry) => {
    const skip = new Set([primaryField, status?.name, image?.name, ...switches.map((field) => field.name)]);
    return viewPaths
      .filter((path) => !skip.has(path))
      .map((path) => {
        const field = (schema.fields ?? []).find((item: any) => item.name === path);
        const text = plain(valueOf(entry, path));
        if (!text) return "";
        if (field?.type === "number" && field?.unit) {
          const amount = Number(text).toLocaleString("nl-NL");
          // Money goes in front (€ 12.500), other units after (95.000 km).
          return /^[€$£]$/.test(field.unit) ? `${field.unit} ${amount}` : `${amount} ${field.unit}`;
        }
        return text;
      })
      .filter(Boolean)
      .slice(0, 2)
      .join(" · ");
  };

  const refresh = () => {
    const prefix = `${api}/collections/${encodeURIComponent(name)}?`;
    void mutate((key) => typeof key === "string" && key.startsWith(prefix));
    if (isConceptBranch(config.branch)) announceSaved();
  };

  const send = async (entry: Entry, set: Record<string, any>) => {
    const response = await fetch(`${api}/entries/${encodeURIComponent(entry.path)}/quick`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, set }),
    });
    await requireApiSuccess(response, t("Could not save"));
  };

  /** Change fields of one item; `also` changes other items first (only one may be on). */
  const change = async (entry: Entry, set: Record<string, any>, message: string, also: { entry: Entry; set: Record<string, any> }[] = []) => {
    const before: Record<string, any> = {};
    for (const key of Object.keys(set)) before[key] = valueOf(entry, key);
    const othersBefore = also.map(({ entry: other, set: otherSet }) => ({
      entry: other,
      set: Object.fromEntries(Object.keys(otherSet).map((key) => [key, valueOf(other, key)])),
    }));
    const apply = (target: Entry, values: Record<string, any>) =>
      setOverrides((current) => ({ ...current, [target.path]: { ...(current[target.path] ?? {}), ...values } }));

    also.forEach(({ entry: other, set: otherSet }) => apply(other, otherSet));
    apply(entry, set);
    setBusy((current) => new Set(current).add(entry.path));
    try {
      for (const { entry: other, set: otherSet } of also) await send(other, otherSet);
      await send(entry, set);
      refresh();
      toast.success(message, {
        action: {
          label: t("Undo"),
          onClick: () => {
            void (async () => {
              try {
                apply(entry, before);
                othersBefore.forEach(({ entry: other, set: otherSet }) => apply(other, otherSet));
                await send(entry, before);
                for (const { entry: other, set: otherSet } of othersBefore) await send(other, otherSet);
                refresh();
              } catch (error: any) {
                toast.error(error?.message || t("Could not save"));
              }
            })();
          },
        },
      });
    } catch (error: any) {
      apply(entry, before);
      othersBefore.forEach(({ entry: other, set: otherSet }) => apply(other, otherSet));
      toast.error(error?.message || t("Could not save"));
    } finally {
      setBusy((current) => { const next = new Set(current); next.delete(entry.path); return next; });
    }
  };

  const setStatus = (entry: Entry, value: string) => {
    if (!status || statusOf(entry) === value) return;
    const set: Record<string, any> = { [status.name]: value };
    // Sold or gone: it no longer belongs on the homepage or in the spotlight.
    if (lastOption && value === lastOption.value) {
      for (const field of switches) if (valueOf(entry, field.name) === true) set[field.name] = false;
    }
    const label = options.find((option) => option.value === value)?.label ?? value;
    void change(entry, set, t("{name} is now {status}", { name: titleOf(entry), status: label }));
  };

  const setSwitch = (entry: Entry, field: any, on: boolean) => {
    const label = field.label || field.name;
    const also = on && field.only_one
      ? items.filter((other) => other.path !== entry.path && valueOf(other, field.name) === true)
        .map((other) => ({ entry: other, set: { [field.name]: false } }))
      : [];
    const message = on
      ? (also.length > 0
        ? t("{name}: {field} on, {other} off", { name: titleOf(entry), field: label.toLowerCase(), other: titleOf(also[0].entry) })
        : t("{name}: {field} on", { name: titleOf(entry), field: label.toLowerCase() }))
      : t("{name}: {field} off", { name: titleOf(entry), field: label.toLowerCase() });
    void change(entry, { [field.name]: on }, message, also);
  };

  const remove = async (entry: Entry) => {
    setDeleting(null);
    if (!entry.sha) return;
    setRemoved((current) => new Set(current).add(entry.path));
    try {
      const params = new URLSearchParams({ sha: entry.sha, type: "content", name });
      const response = await fetch(`${api}/files/${encodeURIComponent(entry.path)}?${params.toString()}`, { method: "DELETE" });
      await requireApiSuccess(response, t("Could not remove"));
      refresh();
      toast.success(t("{name} is removed", { name: titleOf(entry) }), {
        description: t("Removed by mistake? Under More → What changed you can put it back."),
      });
    } catch (error: any) {
      setRemoved((current) => { const next = new Set(current); next.delete(entry.path); return next; });
      toast.error(error?.message || t("Could not remove"));
    }
  };

  const firstLabel = options[0]?.label;
  return (
    <div className={cn("space-y-3 pb-4", className)}>
      {lastOption && (
        <div className="flex gap-2">
          {[false, true].map((last) => (
            <button
              key={String(last)}
              type="button"
              onClick={() => setShowLast(last)}
              className={cn(
                "h-11 rounded-xl border px-4 text-base font-semibold",
                showLast === last ? "border-foreground bg-foreground text-background" : "bg-card",
              )}
            >
              {last ? lastOption.label : firstLabel} ({last ? lastCount : items.length - lastCount})
            </button>
          ))}
        </div>
      )}

      {items.length > 15 && (
        <label className="flex h-12 items-center gap-2 rounded-xl border bg-card px-3 text-base text-muted-foreground">
          <Search className="size-5" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t("Search")}
            className="h-full flex-1 bg-transparent text-foreground outline-none"
          />
        </label>
      )}

      {shown.length === 0 && (
        <p className="rounded-2xl border border-dashed p-6 text-center text-base text-muted-foreground">
          {query ? t("Nothing found.") : t("Nothing here yet.")}
        </p>
      )}

      {shown.map((entry) => {
        const href = `${base}/collection/${encodeURIComponent(name)}/edit/${encodeURIComponent(entry.path)}`;
        const photo = image ? valueOf(entry, image.name) : null;
        const photoPath = Array.isArray(photo) ? photo[0] : photo;
        const subtitle = subtitleOf(entry);
        const highlighted = switches.filter((field) => field.only_one && valueOf(entry, field.name) === true);
        const current = statusOf(entry);
        const working = busy.has(entry.path);
        return (
          <div key={entry.path} className={cn("overflow-hidden rounded-2xl border bg-card", working && "opacity-70")}>
            <Link href={href} className="flex items-center gap-3 p-3 active:bg-accent">
              {image && (
                <span className="flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-muted">
                  {photoPath ? <Thumbnail name={mediaName} path={photoPath} className="size-16 rounded-xl" /> : null}
                </span>
              )}
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[1.05rem] font-semibold">{titleOf(entry)}</span>
                {subtitle && <span className="block truncate text-[0.95rem] text-muted-foreground">{subtitle}</span>}
                {highlighted.length > 0 && (
                  <span className="mt-1 flex flex-wrap gap-1">
                    {highlighted.map((field) => (
                      <span key={field.name} className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-bold text-primary">
                        {field.label || field.name}
                      </span>
                    ))}
                  </span>
                )}
              </span>
              <ChevronRight className="size-5 shrink-0 text-muted-foreground" />
            </Link>

            {status && options.length > 0 && options.length <= 4 && (
              <div className="mx-3 mb-3 flex gap-1 rounded-xl bg-muted p-1" role="radiogroup" aria-label={status.label || status.name}>
                {options.map((option, index) => {
                  const active = current === option.value;
                  const middle = index > 0 && index < options.length - 1;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      disabled={working}
                      onClick={() => setStatus(entry, option.value)}
                      className={cn(
                        "h-11 min-w-0 flex-1 truncate rounded-lg px-1 text-sm font-semibold text-muted-foreground",
                        active && "bg-background text-foreground shadow-sm",
                        active && middle && "bg-orange-100 text-orange-800 dark:bg-orange-950 dark:text-orange-200",
                      )}
                    >
                      {option.label}
                    </button>
                  );
                })}
              </div>
            )}

            {switches.map((field) => (
              <label key={field.name} className="flex min-h-13 items-center gap-3 border-t px-4 py-2 text-base font-medium">
                <span className="flex-1">{field.label || field.name}</span>
                <Switch
                  checked={valueOf(entry, field.name) === true}
                  disabled={working}
                  onCheckedChange={(checked) => setSwitch(entry, field, checked === true)}
                  className="scale-125"
                />
              </label>
            ))}

            {isLast(entry) && canDelete && (
              <button
                type="button"
                onClick={() => setDeleting(entry)}
                className="flex h-13 w-full items-center justify-center gap-2 border-t text-base font-semibold text-destructive active:bg-destructive/10"
              >
                <Trash2 className="size-5" /> {t("Remove")}
              </button>
            )}
          </div>
        );
      })}

      <AlertDialog open={Boolean(deleting)} onOpenChange={(open) => { if (!open) setDeleting(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("Remove {name}?", { name: deleting ? titleOf(deleting) : "" })}</AlertDialogTitle>
            <AlertDialogDescription>
              {isConceptBranch(config.branch)
                ? t("It disappears from your website when you put it online. Removed by mistake? You can put it back.")
                : t("It disappears from your website. Removed by mistake? You can put it back.")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="h-12">{t("Cancel")}</AlertDialogCancel>
            <AlertDialogAction className="h-12 bg-destructive text-white hover:bg-destructive/90" onClick={() => deleting && void remove(deleting)}>
              {t("Remove")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
