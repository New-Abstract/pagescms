"use client";

/**
 * The bar at the bottom of the screen on phones and tablets: switch between
 * editing and the preview, and save. It sits where the thumb is, stays put
 * while scrolling, and sits on top of the keyboard while it is open.
 */

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Check, ChevronLeft, Eye, ListChecks, Loader2, PencilLine, Save, Upload } from "lucide-react";
import { cn } from "@/lib/utils";
import { t } from "@/lib/i18n";

// On touch screens the on-screen keyboard covers the bottom of the screen.
// The bar stays visible: while the keyboard is open it sits right on top of
// it, so Edit, Preview and Save are always one tap away.
const useKeyboardOffset = () => {
  const [offset, setOffset] = useState(0);
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const covered = window.innerHeight - viewport.height - viewport.offsetTop;
        // Small differences are the browser's own toolbars, not a keyboard.
        setOffset(covered > 80 ? Math.round(covered) : 0);
      });
    };
    update();
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    return () => {
      cancelAnimationFrame(frame);
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
    };
  }, []);
  return offset;
};

export function MobileEditBar({
  hasPreview,
  isPreviewOpen,
  onPreviewChange,
  canSave,
  isSaving,
  simple = false,
  isLive = false,
  pageSwitch,
}: {
  hasPreview: boolean;
  isPreviewOpen: boolean;
  onPreviewChange: (open: boolean) => void;
  canSave: boolean;
  isSaving: boolean;
  /** Phone, editing on the website itself: no Edit/Preview switch, just a
   *  hint and, once something changed, one big "Put online". */
  simple?: boolean;
  /** Saving puts it straight on the website (not a concept). */
  isLive?: boolean;
  /** Simple mode, nothing to save yet: switch to another page (with the hint). */
  pageSwitch?: React.ReactNode;
}) {
  const keyboardOffset = useKeyboardOffset();
  const pathname = usePathname() ?? "";

  // Way back: an item goes back to its list, everything else to Start.
  const listMatch = pathname.match(/^(.*\/collection\/[^/]+)\/.+/);
  const repoMatch = pathname.match(/^(\/[^/]+\/[^/]+\/[^/]+)\//);
  const backHref = listMatch ? listMatch[1] : repoMatch ? `${repoMatch[1]}/start` : null;

  // Typing straight in the preview: the keyboard is open over the website.
  // Then the bar steps aside instead of riding up on the keyboard.
  const hidden = Boolean(keyboardOffset && isPreviewOpen);

  // While the preview fills the screen, the form behind it should not scroll.
  useEffect(() => {
    if (!isPreviewOpen || !window.matchMedia("(max-width: 1279px)").matches) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = previous; };
  }, [isPreviewOpen]);

  return (
    <>
    {/* Room at the end of the page, so the bar never covers the last field. */}
    <div aria-hidden className="h-20 xl:hidden" />
    <div
      className={cn(
        "fixed inset-x-0 bottom-0 z-50 border-t bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/85 xl:hidden",
        keyboardOffset ? "" : "pb-[env(safe-area-inset-bottom)]",
        hidden && "hidden",
        simple && isPreviewOpen && "bg-background supports-[backdrop-filter]:bg-background",
      )}
      style={keyboardOffset ? { transform: `translateY(-${keyboardOffset}px)` } : undefined}
    >
      <div className="mx-auto flex max-w-screen-md items-center gap-1.5 px-2.5 py-2.5">
        {backHref && (
          <Link
            href={backHref}
            aria-label={t("Back")}
            className="-ml-1 flex h-12 w-9 shrink-0 items-center justify-center rounded-xl text-muted-foreground active:bg-accent"
          >
            <ChevronLeft className="size-6" />
          </Link>
        )}
        {simple && hasPreview && isPreviewOpen ? (
          <>
            {canSave || isSaving ? (
              <button
                type="submit"
                form="entry-form"
                disabled={isSaving}
                className="flex h-12 flex-1 items-center justify-center gap-2 rounded-xl bg-[var(--brand-dot)] px-3 text-base font-semibold text-black shadow-sm active:opacity-90"
              >
                {isSaving ? <Loader2 className="size-5 animate-spin" /> : <Upload className="size-5" />}
                {isSaving ? t("Saving") : isLive ? t("Put online") : t("Save")}
              </button>
            ) : pageSwitch ?? (
              <span className="min-w-0 flex-1 truncate px-1 text-[15px] text-muted-foreground">
                {t("Tap a text or photo")}
              </span>
            )}
            {/* Everything else on this page (not visible on the site itself). */}
            <button
              type="button"
              onClick={() => onPreviewChange(false)}
              aria-label={t("All texts")}
              className="flex h-12 shrink-0 items-center justify-center gap-1.5 rounded-xl px-3 text-sm font-medium text-muted-foreground active:bg-accent"
            >
              <ListChecks className="size-5" />
              <span className="max-[360px]:sr-only">{t("All texts")}</span>
            </button>
          </>
        ) : (
        <>
        {hasPreview && (
          <div
            role="tablist"
            aria-label={t("View")}
            className="grid h-12 flex-1 grid-cols-2 rounded-xl bg-muted p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={!isPreviewOpen}
              onClick={() => onPreviewChange(false)}
              className={cn(
                "flex min-w-0 items-center justify-center gap-1.5 rounded-lg text-[15px] font-medium transition-colors",
                !isPreviewOpen ? "bg-background text-foreground shadow-sm" : "text-muted-foreground",
              )}
            >
              <PencilLine className="size-4 max-[430px]:hidden" />
              {t("Edit")}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={isPreviewOpen}
              onClick={() => onPreviewChange(true)}
              className={cn(
                "flex min-w-0 items-center justify-center gap-1.5 rounded-lg text-[15px] font-medium transition-colors",
                isPreviewOpen ? "bg-background text-foreground shadow-sm" : "text-muted-foreground",
              )}
            >
              <Eye className="size-4 max-[430px]:hidden" />
              {t("Preview")}
            </button>
          </div>
        )}
        <button
          type="submit"
          form="entry-form"
          disabled={!canSave || isSaving}
          className={cn(
            "flex h-12 items-center justify-center gap-1.5 rounded-xl px-3 font-semibold transition-colors",
            canSave || isSaving ? "text-base" : "text-sm font-medium",
            hasPreview ? "shrink-0" : "flex-1",
            canSave || isSaving
              ? "bg-primary text-primary-foreground shadow-sm active:bg-primary/90"
              : "bg-muted text-muted-foreground",
          )}
        >
          {isSaving
            ? <Loader2 className="size-5 animate-spin" />
            : canSave
              ? <Save className="size-5" />
              : <Check className="size-5" />}
          {isSaving ? t("Saving") : canSave ? t("Save") : t("Saved")}
        </button>
        </>
        )}
      </div>
    </div>
    </>
  );
}
