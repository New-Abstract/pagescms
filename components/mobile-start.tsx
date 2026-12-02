"use client";

/**
 * Webstudio: the start screen on a phone. The same on every site:
 *   - one big button for what this client does most (lib/mobile-setup.ts);
 *   - "Let op": only what needs attention now (new messages, items without
 *     a required detail such as a price);
 *   - "Snel naar": at most three things they change often;
 *   - a small "Can't find it? Just say it" link as a helper.
 * Everything else is under More in the tab bar.
 */

import Link from "next/link";
import { ChevronRight, Sparkles, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { t } from "@/lib/i18n";

export type StartRow = { key: string; href: string; title: string; text: string; Icon: LucideIcon; warn?: boolean };

export function MobileStart({
  greeting,
  main,
  attention,
  quick,
  onAsk,
}: {
  greeting: string;
  main: { href: string; title: string; text: string; Icon: LucideIcon } | null;
  attention: StartRow[];
  quick: StartRow[];
  onAsk?: () => void;
}) {
  const row = ({ key, href, title, text, Icon, warn }: StartRow) => (
    <Link
      key={key}
      href={href}
      className="flex min-h-[4.5rem] items-center gap-4 rounded-2xl border bg-card px-4 py-3 active:bg-accent"
    >
      <span
        className={cn(
          "flex size-12 shrink-0 items-center justify-center rounded-xl",
          warn ? "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200" : "bg-accent text-accent-foreground",
        )}
      >
        <Icon className="size-6" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-lg font-semibold leading-snug">{title}</span>
        <span className="block text-[0.95rem] leading-snug text-muted-foreground">{text}</span>
      </span>
      {warn ? <span aria-hidden className="size-3 shrink-0 rounded-full bg-amber-500" /> : <ChevronRight className="size-5 shrink-0 text-muted-foreground" />}
    </Link>
  );

  return (
    <div className="space-y-5 pb-4">
      <h2 className="text-[1.75rem] leading-tight font-semibold tracking-tight">{greeting}</h2>

      {main && (
        <Link
          href={main.href}
          data-tour="tegels"
          className="flex min-h-[5.5rem] items-center gap-4 rounded-3xl bg-primary px-5 py-4 text-primary-foreground shadow-sm active:scale-[0.98]"
        >
          <span className="flex size-14 shrink-0 items-center justify-center rounded-2xl bg-white/20">
            <main.Icon className="size-7" strokeWidth={2.2} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-xl font-semibold leading-snug">{main.title}</span>
            <span className="block text-[0.95rem] leading-snug opacity-85">{main.text}</span>
          </span>
        </Link>
      )}

      {attention.length > 0 && (
        <section className="space-y-2">
          <h3 className="px-1 text-sm font-bold uppercase tracking-wide text-muted-foreground">{t("Needs attention")}</h3>
          <div className="grid gap-2">{attention.map(row)}</div>
        </section>
      )}

      {quick.length > 0 && (
        <section className="space-y-2">
          <h3 className="px-1 text-sm font-bold uppercase tracking-wide text-muted-foreground">{t("Go to")}</h3>
          <div className="grid gap-2">{quick.map(row)}</div>
        </section>
      )}

      {onAsk && (
        <button
          type="button"
          onClick={onAsk}
          className="flex w-full items-center justify-center gap-2 py-3 text-base font-semibold text-primary"
        >
          <Sparkles className="size-5" /> {t("Can't find something? Just say it")}
        </button>
      )}
    </div>
  );
}
