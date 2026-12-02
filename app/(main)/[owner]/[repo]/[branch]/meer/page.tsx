"use client";

/**
 * Webstudio phone: "Meer", the fourth tab. Everything that is not an
 * everyday task, in the three fixed kinds (lists, pages, fixed details),
 * then photos, visitors, Google and what changed. Only what this client may
 * see: the config is already limited to their rights.
 */

import { useMemo } from "react";
import Link from "next/link";
import { ChartColumn, ChevronRight, ExternalLink, FolderOpen, Globe, History, Monitor, Search, type LucideIcon } from "lucide-react";
import { useConfig } from "@/contexts/config-context";
import { useRepoHeader } from "@/components/repo/repo-header-context";
import { useStatsAllowed } from "@/components/repo/repo-sidebar";
import { DocumentTitle, formatRepoBranchTitle } from "@/components/document-title";
import { contentIcon } from "@/lib/content-icons";
import { getMobileSetup, TAP_PARAM, type MobileItem } from "@/lib/mobile-setup";
import { getSiteUrl } from "@/lib/deploy-watch";
import { siteDeclaresSeo } from "@/lib/seo-shared";
import { t } from "@/lib/i18n";

type Row = { key: string; href: string; title: string; text?: string; Icon: LucideIcon; external?: boolean };

const RowLink = ({ href, title, text, Icon, external }: Row) => {
  const inner = (
    <>
      <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-accent text-accent-foreground">
        <Icon className="size-5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[1.05rem] font-semibold leading-snug">{title}</span>
        {text && <span className="block truncate text-sm text-muted-foreground">{text}</span>}
      </span>
      {external ? <ExternalLink className="size-5 shrink-0 text-muted-foreground" /> : <ChevronRight className="size-5 shrink-0 text-muted-foreground" />}
    </>
  );
  const className = "flex min-h-16 items-center gap-3 px-4 py-2.5 active:bg-accent";
  return external
    ? <a href={href} target="_blank" rel="noreferrer noopener" className={className}>{inner}</a>
    : <Link href={href} className={className}>{inner}</Link>;
};

const Section = ({ title, rows }: { title: string; rows: Row[] }) =>
  rows.length === 0 ? null : (
    <section className="space-y-2">
      <h3 className="px-1 text-sm font-bold uppercase tracking-wide text-muted-foreground">{title}</h3>
      <div className="divide-y overflow-hidden rounded-2xl border bg-card">
        {rows.map((row) => <RowLink {...row} key={row.key} />)}
      </div>
    </section>
  );

export default function Page() {
  const { config } = useConfig();
  if (!config) throw new Error("Configuration not found.");
  const statsAllowed = useStatsAllowed(config.owner, config.repo, config.branch);
  const logAllowed = useStatsAllowed(config.owner, config.repo, config.branch, "activity");

  const headerNode = useMemo(() => <h1 className="font-semibold text-lg">{t("More")}</h1>, []);
  useRepoHeader({ header: headerNode });

  const base = `/${config.owner}/${config.repo}/${encodeURIComponent(config.branch)}`;
  const object = config.object as any;
  const setup = useMemo(() => getMobileSetup(object, base), [object, base]);

  const toRow = (entry: MobileItem): Row => ({
    key: entry.name,
    href: entry.kind === "page" && entry.item.type === "file" ? `${entry.href}?${TAP_PARAM}=tekst` : entry.href,
    title: entry.label,
    text: entry.item.description || undefined,
    Icon: contentIcon(entry.item),
  });

  const lists = setup.lists.filter((entry) => entry.name !== setup.tab?.name).map(toRow);
  const pages = setup.pages.map(toRow);
  const details = setup.details.map(toRow);
  const photos: Row[] = (object.media ?? []).map((media: any) => ({
    key: `media-${media.name || "default"}`,
    href: `${base}/media/${encodeURIComponent(media.name || "default")}`,
    title: media.label || t("Photos"),
    text: t("Add new photos"),
    Icon: FolderOpen,
  }));

  const site: Row[] = [];
  if (statsAllowed) site.push({ key: "bezoekers", href: `${base}/bezoekers`, title: t("Visitors"), text: t("How many people visit your website"), Icon: ChartColumn });
  if (siteDeclaresSeo(object)) site.push({ key: "google", href: `${base}/google`, title: t("Google"), text: t("How your pages show up in Google"), Icon: Search });
  if (logAllowed) site.push({ key: "logboek", href: `${base}/logboek`, title: t("What changed"), text: t("Put something back"), Icon: History });
  const siteUrl = getSiteUrl(object);
  if (siteUrl) site.push({ key: "site", href: siteUrl, title: t("View website"), Icon: Globe, external: true });

  return (
    <div className="mx-auto w-full max-w-xl space-y-5 pb-4">
      <DocumentTitle title={formatRepoBranchTitle(t("More"), config.owner, config.repo, config.branch)} />
      <Section title={t("Pages")} rows={pages} />
      <Section title={lists.length === setup.lists.length ? t("Lists") : t("Other lists")} rows={lists} />
      <Section title={t("Fixed details")} rows={details} />
      <Section title={t("Photos")} rows={photos} />
      <Section title={t("Your website")} rows={site} />
      <p className="flex items-start gap-3 rounded-2xl border border-dashed p-4 text-sm text-muted-foreground">
        <Monitor className="mt-0.5 size-5 shrink-0" />
        {t("Want to change everything at once, like the layout of a page? That works best on a computer.")}
      </p>
    </div>
  );
}
