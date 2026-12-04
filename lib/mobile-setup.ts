/**
 * Webstudio phone: one fixed layout for every site.
 *
 * Every site has three kinds of content, each changed in one fixed way:
 *   - lists (collections): products, cars, articles, news, workshops;
 *   - pages (files with a preview): texts and photos, changed on the site itself;
 *   - fixed details (files without a preview): opening hours, contact.
 *
 * The bottom tab bar is always Start / the main list (or "Website") /
 * Messages / More. A website builder can steer it in .pages.yml:
 *
 *   mobile:
 *     tab: occasions          # the second tab
 *     main: occasions         # the big button on Start (a list = "add new")
 *     quick: [algemeen]       # at most 3 under "Snel naar"
 *
 * Without it the CMS guesses: the first list that is not a list of pages
 * becomes the tab and the big button.
 */

import { t } from "@/lib/i18n";

export type MobileItem = {
  name: string;
  label: string;
  href: string;
  kind: "list" | "page" | "details";
  item: any;
};

export type MobileSetup = {
  /** Second tab: a list, or the main page ("Website") when there is no list. */
  tab: (MobileItem & { tabLabel: string }) | null;
  /** The big button on Start. */
  main: { href: string; title: string; text: string; kind: "new" | "page" | "open" } | null;
  /** Under "Snel naar" on Start. */
  quick: MobileItem[];
  lists: MobileItem[];
  pages: MobileItem[];
  details: MobileItem[];
};

/** Query parameter that opens a page preview on a phone, ready to tap. */
export const TAP_PARAM = "tik";
/** With TAP_PARAM: open this field straight away (it was tapped on another page). */
export const TAP_FIELD_PARAM = "veld";
export type TapMode = "tekst" | "foto";

const flatten = (items: any[]): any[] =>
  items.flatMap((item) => (item?.type === "group" ? flatten(item.items ?? []) : [item]));

export const looksLikePages = (item: any) =>
  /pagin|page/i.test(`${item?.name ?? ""} ${item?.label ?? ""} ${item?.path ?? ""}`);

// Fixed details often have a preview too (the footer shows them), so the name decides.
export const looksLikeDetails = (item: any) =>
  /gegevens|contact|openingstijd|instelling|setting|algemeen|general|details|footer|adres|address|bedrijf|company/i
    .test(`${item?.name ?? ""} ${item?.label ?? ""}`);

/** A page of the website: on a phone it opens as the site itself, ready to tap. */
export const isWebsitePage = (item: any) =>
  Boolean(item?.preview) && (item.type === "collection" ? looksLikePages(item) : !looksLikeDetails(item));

const kindOf = (item: any): MobileItem["kind"] => {
  if (item.type === "collection") return looksLikePages(item) ? "page" : "list";
  return item.preview && !looksLikeDetails(item) ? "page" : "details";
};

/**
 * Things only the website builder needs (the redirects list): never on the
 * phone, not in Snel naar, Meer or "Zeg het maar".
 */
export const isTechnical = (item: any, object: any) =>
  item?.type === "file"
  && ((typeof object?.redirects === "string" && item.path === object.redirects)
    || /doorverwijz|redirect/i.test(`${item.name ?? ""} ${item.label ?? ""}`));

export const getMobileSetup = (object: any, base: string): MobileSetup => {
  const content = flatten(object?.content ?? []).filter((item) => item && item.name && item.mobile !== false && !isTechnical(item, object));
  const toItem = (item: any): MobileItem => ({
    name: item.name,
    label: item.label || item.name,
    href: `${base}/${item.type}/${encodeURIComponent(item.name)}`,
    kind: kindOf(item),
    item,
  });
  const all = content.map(toItem);
  const byName = new Map(all.map((entry) => [entry.name, entry]));
  const lists = all.filter((entry) => entry.kind === "list");
  const pages = all.filter((entry) => entry.kind === "page");
  const details = all.filter((entry) => entry.kind === "details");
  const settings = object?.mobile ?? {};

  // Second tab: the chosen list, else the first list, else the main page.
  const chosenTab = settings.tab ? byName.get(settings.tab) : undefined;
  const tabList = chosenTab && chosenTab.item.type === "collection" ? chosenTab : lists[0];
  const mainPage = pages.find((entry) => entry.item.type === "file") ?? pages[0];
  const tab = tabList
    ? { ...tabList, tabLabel: tabList.label }
    : mainPage
      ? { ...mainPage, tabLabel: t("Website"), href: mainPage.item.type === "file" ? `${mainPage.href}?${TAP_PARAM}=tekst` : mainPage.href }
      : null;

  // Big button: the chosen item, else "add" to the tab list, else change the main page.
  const chosenMain = settings.main ? byName.get(settings.main) : undefined;
  const mainSource = chosenMain ?? tabList ?? mainPage;
  let main: MobileSetup["main"] = null;
  if (mainSource) {
    const title = typeof mainSource.item.mobile === "string" ? mainSource.item.mobile : undefined;
    if (mainSource.item.type === "collection" && mainSource.kind === "list") {
      main = { href: `${mainSource.href}/new`, title: title || t("Add to {label}", { label: mainSource.label }), text: t("Tap to add a new one"), kind: "new" };
    } else if (mainSource.kind === "page" && mainSource.item.type === "file") {
      main = { href: `${mainSource.href}?${TAP_PARAM}=tekst`, title: title || t("Change your website"), text: t("Tap a text or photo"), kind: "page" };
    } else {
      main = { href: mainSource.href, title: title || mainSource.label, text: t("Open and change"), kind: "open" };
    }
  }

  // "Snel naar": the chosen ones, else fixed details marked mobile, else the first fixed details.
  const chosenQuick = Array.isArray(settings.quick)
    ? settings.quick.map((name: string) => byName.get(name)).filter(Boolean) as MobileItem[]
    : [];
  const marked = all.filter((entry) => entry.item.mobile && entry !== tabList && entry !== mainSource);
  const quick = (chosenQuick.length > 0 ? chosenQuick : marked.length > 0 ? marked : details).slice(0, 3);

  return { tab, main, quick, lists, pages, details };
};

/** Field options for the phone list: status buttons, quick switches, a photo. */
export const getListFieldsForPhone = (schema: any) => {
  const fields: any[] = Array.isArray(schema?.fields) ? schema.fields : [];
  const visible = fields.filter((field) => field && !field.hidden);
  const status = visible.find((field) => field.status && field.type === "select" && !field.options?.multiple) ?? null;
  const switches = visible.filter((field) => field.type === "boolean" && (field.quick || field.only_one));
  const image = visible.find((field) => field.type === "image") ?? null;
  return { status, switches, image };
};

/** Options of a select field as [value, label] pairs. */
export const selectOptions = (field: any): { value: string; label: string }[] => {
  const values = field?.options?.values ?? [];
  if (!Array.isArray(values)) return [];
  return values.map((option: any) =>
    typeof option === "object" && option !== null
      ? { value: String(option.value ?? option.name ?? ""), label: String(option.label ?? option.value ?? option.name ?? "") }
      : { value: String(option), label: String(option) },
  );
};
