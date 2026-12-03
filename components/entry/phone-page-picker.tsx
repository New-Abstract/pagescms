"use client";

/**
 * Webstudio phone: switch to another page of the website in one tap. A small
 * button on top of the site ("Homepage ⌄") opens a list of all pages: the
 * pages of the site (files with a preview) and the pages a client made
 * themselves (a collection of pages). Tapping one opens it, ready to tap.
 */

import { useState } from "react";
import Link from "next/link";
import { ChevronDown, FileText, Home, Loader } from "lucide-react";
import { useConfig } from "@/contexts/config-context";
import { getPrimaryField } from "@/lib/schema";
import { looksLikeDetails, looksLikePages, isTechnical, TAP_PARAM } from "@/lib/mobile-setup";
import { t } from "@/lib/i18n";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";

type PageLink = { key: string; label: string; href: string; home?: boolean };

const flatten = (items: any[]): any[] =>
  items.flatMap((item) => (item?.type === "group" ? flatten(item.items ?? []) : [item]));

/** A title can be plain text or one per language ({ nl, de }). */
const textOf = (value: unknown): string => {
  if (typeof value === "string") return value;
  if (value && typeof value === "object") {
    for (const inner of Object.values(value as Record<string, unknown>)) {
      const text = textOf(inner);
      if (text) return text;
    }
  }
  return "";
};

export function PhonePagePicker({ current }: { current: string }) {
  const { config } = useConfig();
  const [open, setOpen] = useState(false);
  const [pages, setPages] = useState<PageLink[] | null>(null);

  if (!config) return null;
  const base = `/${config.owner}/${config.repo}/${encodeURIComponent(config.branch)}`;
  const object = config.object as any;

  const load = async () => {
    const content = flatten(object?.content ?? []).filter((item) => item?.name && item.mobile !== false && !isTechnical(item, object));
    const files: PageLink[] = content
      .filter((item) => item.type === "file" && item.preview && !looksLikeDetails(item))
      .map((item, index) => ({
        key: item.name,
        label: item.label || item.name,
        href: `${base}/file/${encodeURIComponent(item.name)}?${TAP_PARAM}=tekst`,
        home: index === 0,
      }));
    const lists = content.filter((item) => item.type === "collection" && item.preview && looksLikePages(item));
    const made = await Promise.all(lists.map(async (list) => {
      try {
        const primary = getPrimaryField(list) || "title";
        const params = new URLSearchParams({ path: list.path, fields: String(primary) });
        const response = await fetch(`/api/${config.owner}/${config.repo}/${encodeURIComponent(config.branch)}/collections/${encodeURIComponent(list.name)}?${params}`);
        const payload = await response.json().catch(() => null);
        const entries: any[] = response.ok ? payload?.data?.contents ?? [] : [];
        return entries
          .filter((entry) => entry?.type === "file")
          .map((entry) => ({
            key: `${list.name}/${entry.path}`,
            label: textOf(entry.fields?.[String(primary).split(".")[0]]) || String(entry.name).replace(/\.[^.]+$/, ""),
            href: `${base}/collection/${encodeURIComponent(list.name)}/edit/${encodeURIComponent(entry.path)}?${TAP_PARAM}=tekst`,
          }));
      } catch {
        return [];
      }
    }));
    setPages([...files, ...made.flat()]);
  };

  return (
    <>
      <button
        type="button"
        onClick={() => { setOpen(true); if (!pages) void load(); }}
        aria-label={t("Which page?")}
        className="flex h-12 min-w-0 flex-1 flex-col items-start justify-center rounded-xl px-2 text-left active:bg-accent"
      >
        <span className="flex max-w-full items-center gap-1 text-[15px] font-semibold leading-tight">
          <span className="truncate">{current}</span>
          <ChevronDown className="size-4 shrink-0" />
        </span>
        <span className="max-w-full truncate text-[13px] leading-tight text-muted-foreground">{t("Tap a text or photo")}</span>
      </button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="bottom" className="max-h-[80dvh] rounded-t-3xl">
          <SheetHeader>
            <SheetTitle className="text-xl">{t("Which page?")}</SheetTitle>
            <SheetDescription>{t("Tap a page to change it.")}</SheetDescription>
          </SheetHeader>
          <div className="space-y-2 overflow-y-auto px-4 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
            {!pages && (
              <div className="flex justify-center py-6 text-muted-foreground"><Loader className="size-6 animate-spin" /></div>
            )}
            {pages?.map((page) => {
              const Icon = page.home ? Home : FileText;
              const isCurrent = page.label === current;
              return (
                <Link
                  key={page.key}
                  href={page.href}
                  onClick={() => setOpen(false)}
                  className={`flex min-h-14 items-center gap-3 rounded-2xl border px-4 py-3 text-lg font-semibold active:bg-accent ${isCurrent ? "border-primary/50 bg-primary/5" : "bg-card"}`}
                >
                  <Icon className="size-5 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 truncate">{page.label}</span>
                </Link>
              );
            })}
          </div>
        </SheetContent>
      </Sheet>
    </>
  );
}
