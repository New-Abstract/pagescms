"use client";

/**
 * Webstudio phone: "Kun je iets niet vinden? Zeg het maar".
 *
 * The client types what they want ("openingstijden kerst", "prijs van de
 * golf"). First the words are matched against the names of everything they
 * may change (free, instant). Only when that finds nothing clear, the free
 * AI help picks the best place (lib/ai.ts aiAsk). It only shows WHERE it is:
 * the client opens the screen and changes it there. Nothing changes by itself.
 */

import { useMemo, useState } from "react";
import Link from "next/link";
import { ChevronRight, Loader, Sparkles } from "lucide-react";
import { useConfig } from "@/contexts/config-context";
import { contentIcon } from "@/lib/content-icons";
import { isTechnical } from "@/lib/mobile-setup";
import { t } from "@/lib/i18n";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

type Place = {
  key: string;
  href: string;
  label: string;
  where?: string;
  words: string;
  item: any;
};

const flatten = (items: any[]): any[] =>
  items.flatMap((item) => (item?.type === "group" ? flatten(item.items ?? []) : [item]));

const normalize = (text: string) =>
  text.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9 ]+/g, " ");

// Names of the fields, and of the parts of a page (blocks such as "Bloemwerk",
// "Galerie"), so "bloemen" finds the homepage of a flower shop.
const fieldLabels = (fields: any[] | undefined, depth = 0): string[] =>
  depth > 3 || !Array.isArray(fields)
    ? []
    : fields.flatMap((field: any) => field && !field.hidden
      ? [
          String(field.label || field.name || ""),
          ...fieldLabels(field.fields, depth + 1),
          ...(Array.isArray(field.blocks)
            ? field.blocks.flatMap((block: any) => [String(block?.label || block?.name || ""), ...fieldLabels(block?.fields, depth + 1)])
            : []),
        ]
      : []);

/** The parts of a page people would name: blocks and anchors, not every field. */
const partLabels = (item: any): string[] => {
  const parts: string[] = [];
  for (const field of item?.fields ?? []) {
    for (const block of Array.isArray(field?.blocks) ? field.blocks : []) {
      if (block?.label) parts.push(String(block.label).replace(/\s*\(.*\)\s*$/, ""));
    }
  }
  for (const anchor of item?.anchors ?? []) if (anchor?.label) parts.push(String(anchor.label));
  return Array.from(new Set(parts.filter(Boolean)));
};

// Words that say nothing about where something is ("op de site zetten").
const STOP = new Set(("de het een en of van in op aan te voor met mijn ik wil wilt kan hoe waar wat is zijn er erop eraf erin " +
  "even graag iets nieuw nieuwe zetten plaatsen toevoegen bijzetten erbij weghalen verwijderen veranderen aanpassen wijzigen " +
  "site website webpagina pagina online the a an of to my i want how where what change add put new site website page")
  .split(" "));

const score = (query: string, place: Place) => {
  const words = normalize(query).split(" ").filter((word) => word.length > 2 && !STOP.has(word));
  if (words.length === 0) return 0;
  const haystack = normalize(place.words);
  const title = normalize(place.label);
  return words.reduce((sum, word) => {
    const stem = word.length > 5 ? word.slice(0, -2) : word;
    if (title.includes(stem)) return sum + 3;
    if (haystack.includes(stem)) return sum + 1;
    return sum;
  }, 0);
};

export function AskSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { config } = useConfig();
  const [question, setQuestion] = useState("");
  const [results, setResults] = useState<Place[] | null>(null);
  const [busy, setBusy] = useState(false);

  const places = useMemo<Place[]>(() => {
    if (!config) return [];
    const base = `/${config.owner}/${config.repo}/${encodeURIComponent(config.branch)}`;
    const object = config.object as any;
    const content = flatten(object?.content ?? []).filter((item) => item?.name && !isTechnical(item, object));
    const list: Place[] = content.map((item) => {
      const fields = fieldLabels(item.fields);
      const parts = partLabels(item);
      return {
        key: item.name,
        href: `${base}/${item.type}/${encodeURIComponent(item.name)}${item.type === "file" && item.preview ? "?tik=tekst" : ""}`,
        label: item.label || item.name,
        where: (parts.length > 0 ? parts : fields).slice(0, 4).join(", "),
        // The description is left out: its example sentences ("op de site")
        // made the wrong things match.
        words: [item.label, item.name, ...parts, ...fields].filter(Boolean).join(" "),
        item,
      };
    });
    for (const media of object?.media ?? []) {
      list.push({
        key: `media-${media.name || "default"}`,
        href: `${base}/media/${encodeURIComponent(media.name || "default")}`,
        label: media.label || t("Photos"),
        words: `${media.label ?? ""} foto fotos afbeelding plaatje photo image`,
        item: { type: "media" },
      });
    }
    return list;
  }, [config]);

  const reset = (next: boolean) => {
    if (!next) {
      setQuestion("");
      setResults(null);
    }
    onOpenChange(next);
  };

  const search = async (event?: React.FormEvent) => {
    event?.preventDefault();
    const text = question.trim();
    if (!text || busy) return;
    const ranked = places
      .map((place) => ({ place, points: score(text, place) }))
      .filter((entry) => entry.points > 0)
      .sort((a, b) => b.points - a.points);
    // A clear winner by name: no AI needed.
    if (ranked.length > 0 && (ranked[0].points >= 3 || ranked.length === 1)) {
      setResults(ranked.slice(0, 3).map((entry) => entry.place));
      return;
    }
    if (!config) return;
    setBusy(true);
    try {
      const response = await fetch(`/api/${config.owner}/${config.repo}/${encodeURIComponent(config.branch)}/ai`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          task: "ask",
          text,
          places: places.map((place) => `${place.label}${place.where ? ` (${place.where})` : ""}`),
        }),
      });
      const payload = await response.json().catch(() => null);
      const index = response.ok ? payload?.data?.index : -1;
      const picked = typeof index === "number" && index >= 0 ? places[index] : undefined;
      const rest = ranked.map((entry) => entry.place).filter((place) => place !== picked);
      setResults([...(picked ? [picked] : []), ...rest].slice(0, 3));
    } catch {
      setResults(ranked.slice(0, 3).map((entry) => entry.place));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet open={open} onOpenChange={reset}>
      <SheetContent side="bottom" className="max-h-[85dvh] rounded-t-3xl">
        <SheetHeader>
          <SheetTitle className="text-xl">{t("What do you want to change?")}</SheetTitle>
          <SheetDescription>{t("Say it in your own words. We show you where it is.")}</SheetDescription>
        </SheetHeader>
        <div className="space-y-4 overflow-y-auto px-4 pb-6">
          <form onSubmit={search} className="flex gap-2">
            <Input
              autoFocus
              value={question}
              onChange={(event) => { setQuestion(event.target.value); setResults(null); }}
              placeholder={t("For example: opening hours at Christmas")}
              className="h-12 text-base"
              enterKeyHint="search"
            />
            <Button type="submit" size="lg" className="h-12" disabled={!question.trim() || busy}>
              {busy ? <Loader className="size-5 animate-spin" /> : <Sparkles className="size-5" />}
              <span className="sr-only">{t("Search")}</span>
            </Button>
          </form>

          {results && results.length === 0 && (
            <p className="rounded-2xl border border-dashed p-4 text-base text-muted-foreground">
              {t("We couldn't find that. Try other words, or look under More.")}
            </p>
          )}

          {results && results.length > 0 && (
            <div className="space-y-2">
              <p className="px-1 text-sm font-bold uppercase tracking-wide text-muted-foreground">
                {results.length === 1 ? t("It is here") : t("It is probably here")}
              </p>
              {results.map((place, index) => {
                const Icon = place.item.type === "media" ? Sparkles : contentIcon(place.item);
                return (
                  <Link
                    key={place.key}
                    href={place.href}
                    onClick={() => reset(false)}
                    className={`flex min-h-[4.5rem] items-center gap-4 rounded-2xl border px-4 py-3 active:bg-accent ${index === 0 ? "border-primary/50 bg-primary/5" : "bg-card"}`}
                  >
                    <span className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-accent text-accent-foreground">
                      <Icon className="size-6" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-lg font-semibold leading-snug">{place.label}</span>
                      {place.where && <span className="block truncate text-[0.95rem] text-muted-foreground">{place.where}</span>}
                    </span>
                    <span className="flex shrink-0 items-center gap-1 text-sm font-semibold text-primary">
                      {t("Open")} <ChevronRight className="size-4" />
                    </span>
                  </Link>
                );
              })}
              <p className="px-1 text-sm text-muted-foreground">{t("Nothing changes until you change it yourself.")}</p>
            </div>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
