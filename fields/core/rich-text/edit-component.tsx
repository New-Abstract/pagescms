"use client";

import { shrinkImage } from "@/lib/image-resize";
import {
  forwardRef,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useFormContext } from "react-hook-form";
import { createPortal } from "react-dom";
import { AiHelpButton } from "@/components/ai-help";
import { Editor, type ImagePickerContext } from "@/components/ui/editor";
import { cleanToolbar } from "@/components/ui/editor/simple-toolbar";
import { cleanTextStyles } from "@/components/ui/editor/site-extensions";
import { t } from "@/lib/i18n";
import { useSitePages } from "@/lib/site-pages";
import { Textarea } from "@/components/ui/textarea";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import {
  MediaDialog,
  type MediaDialogHandle,
} from "@/components/media/media-dialog";
import { useConfig } from "@/contexts/config-context";
import { useRepo } from "@/contexts/repo-context";
import { getSchemaByName } from "@/lib/schema";
import {
  getRawUrl,
  getRelativeUrl,
  htmlSwapPrefix,
  rawToRelativeUrls,
  relativeToRawUrls,
  swapPrefix,
} from "@/lib/github-image";
import {
  decodePathSafely,
  extensionCategories,
  getFileExtension,
  getUploadFileName,
  joinPathSegments,
  normalizeMediaPath,
  normalizePath,
} from "@/lib/utils/file";
import type { ApiResponse, FileSaveData } from "@/types/api";
import type { Field } from "@/types/field";
import "./edit-component.css";
import {
  isAbsolutePath,
  isDataUrl,
  isExternalUrl,
  rewriteMarkdownImagesAsync,
  rewriteMarkdownImagesSync,
} from "./markdown-images";

type MediaSchema = {
  name: string;
  input: string;
  output: string;
  extensions?: string[];
  rename?: boolean | "safe" | "random";
};

type FieldOptions = {
  format?: "html" | "markdown";
  switcher?: boolean;
  media?: false | string;
  path?: string;
  extensions?: string[];
  categories?: string[];
  rename?: boolean | "safe" | "random";
  /** Simple editor: the buttons to show (or true for all). See components/ui/editor/simple-toolbar.tsx. */
  toolbar?: unknown;
  /** Text styles from the site's design: [{ label, class, preview? }]. Needs format: html. */
  styles?: unknown;
  placeholder?: string;
};

// How long after the last keystroke the live preview gets the new text.

/** Nothing typed yet: no value, or the empty paragraph the editor starts with. */
const isBlankEditorValue = (value: unknown) =>
  value == null || (typeof value === "string" && /^(\s|<p>(\s|<br\s*\/?>)*<\/p>)*$/.test(value));
const PREVIEW_SYNC_DELAY_MS = 350;

type EditProps = {
  name?: string;
  value?: string;
  field?: Field & {
    options?: FieldOptions;
  };
  labelSlotId?: string;
  registerBeforeSubmitHook?: (
    key: string,
    hook: () => void | Promise<void>,
  ) => () => void;
  onChangeRegistered?: () => void;
  onChange: (value: string) => void;
};

const EditComponent = forwardRef(
  (props: EditProps, ref: React.Ref<HTMLDivElement>) => {
    const { config } = useConfig();
    const { isPrivate } = useRepo();
    const sitePages = useSitePages();

    const {
      value,
      field,
      onChange,
      name,
      registerBeforeSubmitHook,
      onChangeRegistered,
    } = props;
    void ref;
    const form = useFormContext();

    const options = field?.options ?? {};
    const isReadonly = Boolean(field?.readonly);
    const format = options.format === "html" ? "html" : "markdown";
    const toolbar = useMemo(() => cleanToolbar(options.toolbar), [options.toolbar]);
    // Styles and empty space are classes in the HTML; Markdown can't keep them.
    const textStyles = useMemo(
      () => (format === "html" ? cleanTextStyles(options.styles) : []),
      [format, options.styles],
    );
    const simpleToolbar = useMemo(
      () => (toolbar && format !== "html" ? toolbar.filter((item) => item !== "space") : toolbar),
      [format, toolbar],
    );
    // The simple editor hides the HTML/Markdown source unless the site asks for it.
    const showSwitcher = toolbar ? options.switcher === true : options.switcher !== false;
    const canonicalValue = typeof value === "string" ? value : "";
    const [labelSlotEl, setLabelSlotEl] = useState<HTMLElement | null>(null);

    const [mode, setMode] = useState<"editor" | "source">("editor");
    const [sourceValue, setSourceValue] = useState(canonicalValue);
    const [editorValue, setEditorValue] = useState(canonicalValue);
    const [isTransforming, setIsTransforming] = useState(false);
    const [hasHydratedEditor, setHasHydratedEditor] = useState(false);
    const [pendingUploads, setPendingUploads] = useState(0);
    const pendingUploadsRef = useRef(0);
    pendingUploadsRef.current = pendingUploads;
    const editorDirtyRef = useRef(false);
    const editorValueRef = useRef(canonicalValue);
    const syncedEditorValueRef = useRef(canonicalValue);
    const onChangeRef = useRef(onChange);
    const modeRef = useRef(mode);
    const skipNextSourceToEditorForCanonicalRef = useRef<string | null>(null);
    const transformSeqRef = useRef(0);
    const mediaDialogRef = useRef<MediaDialogHandle>(null);
    const imageSubmitInFlightRef = useRef(false);
    const pendingImageSelectionRef = useRef<{
      context?: ImagePickerContext;
      resolve: (result: { kind: "url"; src: string } | null) => void;
      settled: boolean;
    } | null>(null);

    useEffect(() => {
      if (!props.labelSlotId || typeof document === "undefined") {
        setLabelSlotEl(null);
        return;
      }
      setLabelSlotEl(document.getElementById(props.labelSlotId));
    }, [props.labelSlotId]);

    const mediaConfig = useMemo<MediaSchema | undefined>(() => {
      if (!config?.object?.media?.length || options.media === false)
        return undefined;
      if (options.media && typeof options.media === "string") {
        return getSchemaByName(config.object, options.media, "media") as
          | MediaSchema
          | undefined;
      }
      return config.object.media[0] as MediaSchema | undefined;
    }, [config?.object, options.media]);

    const rootPath = useMemo(() => {
      if (!mediaConfig) return undefined;
      if (!options.path) return mediaConfig.input;

      const normalizedPath = normalizePath(options.path);
      const normalizedMediaRoot = normalizePath(mediaConfig.input);

      if (!normalizedPath.startsWith(normalizedMediaRoot)) {
        return mediaConfig.input;
      }

      return normalizedPath;
    }, [mediaConfig, options.path]);

    const allowedExtensions = useMemo(() => {
      if (!mediaConfig) return extensionCategories.image;

      let extensions = [...extensionCategories.image];

      if (Array.isArray(options.extensions) && options.extensions.length > 0) {
        extensions = options.extensions;
      } else if (
        Array.isArray(options.categories) &&
        options.categories.length > 0
      ) {
        extensions = options.categories.flatMap(
          (category) => extensionCategories[category] || [],
        );
      }

      const mediaExtensions = mediaConfig.extensions;
      if (Array.isArray(mediaExtensions) && mediaExtensions.length > 0) {
        extensions = extensions.filter((extension) =>
          mediaExtensions.includes(extension),
        );
      }

      return extensions;
    }, [mediaConfig, options.categories, options.extensions]);

    const toDisplayImageUrl = useCallback(
      async (url: string) => {
        if (!config || !mediaConfig) return url;
        if (!url || isExternalUrl(url) || isDataUrl(url)) return url;
        const decodedUrl = normalizeMediaPath(decodePathSafely(url));
        const canonicalOutputPath = swapPrefix(
          decodedUrl,
          mediaConfig.input,
          mediaConfig.output,
        );

        const inputPath = swapPrefix(
          decodedUrl,
          mediaConfig.output,
          mediaConfig.input,
          true,
        );
        const normalizedInputPath = normalizePath(inputPath);
        const mediaInputRoot = normalizePath(mediaConfig.input);
        if (
          isAbsolutePath(decodedUrl) &&
          !normalizedInputPath.startsWith(mediaInputRoot)
        ) {
          return url;
        }

        try {
          const rawUrl = await getRawUrl(
            config.owner,
            config.repo,
            config.branch,
            mediaConfig.name,
            normalizedInputPath,
            isPrivate,
            true,
          );
          // Keep output-space path canonical when raw URL resolution misses.
          return rawUrl || canonicalOutputPath;
        } catch {
          return canonicalOutputPath;
        }
      },
      [config, isPrivate, mediaConfig],
    );

    const toCanonicalImageUrl = useCallback(
      (url: string) => {
        if (!config || !mediaConfig) return url;
        if (!url) return url;
        if (isExternalUrl(url) && !url.startsWith("https://raw.githubusercontent.com/")) {
          return url;
        }

        const relativePath = getRelativeUrl(
          config.owner,
          config.repo,
          config.branch,
          url,
          false,
        );
        const normalizedRelativePath = normalizeMediaPath(
          decodePathSafely(relativePath),
        );

        return swapPrefix(
          normalizedRelativePath,
          mediaConfig.input,
          mediaConfig.output,
        );
      },
      [config, mediaConfig],
    );

    const sourceToEditor = useCallback(
      async (source: string) => {
        if (!mediaConfig || !config || !source) return source;

        if (format === "html") {
          const withInputPrefix = htmlSwapPrefix(
            source,
            mediaConfig.output,
            mediaConfig.input,
            true,
          );
          return relativeToRawUrls(
            config.owner,
            config.repo,
            config.branch,
            mediaConfig.name,
            withInputPrefix,
            isPrivate,
          );
        }

        const withInputPrefixInMd = rewriteMarkdownImagesSync(source, (url) =>
          swapPrefix(url, mediaConfig.output, mediaConfig.input, true),
        );
        const withInputPrefixEverywhere = htmlSwapPrefix(
          withInputPrefixInMd,
          mediaConfig.output,
          mediaConfig.input,
          true,
        );
        const htmlNormalized = await relativeToRawUrls(
          config.owner,
          config.repo,
          config.branch,
          mediaConfig.name,
          withInputPrefixEverywhere,
          isPrivate,
        );
        return rewriteMarkdownImagesAsync(htmlNormalized, toDisplayImageUrl);
      },
      [config, format, isPrivate, mediaConfig, toDisplayImageUrl],
    );

    const editorToSource = useCallback(
      async (editorContent: string) => {
        if (!mediaConfig || !config || !editorContent) return editorContent;

        if (format === "html") {
          const withRelativeUrls = rawToRelativeUrls(
            config.owner,
            config.repo,
            config.branch,
            editorContent,
          );
          return htmlSwapPrefix(
            withRelativeUrls,
            mediaConfig.input,
            mediaConfig.output,
          );
        }

        const withRelativeMd = rewriteMarkdownImagesSync(
          editorContent,
          toCanonicalImageUrl,
        );
        const withRelativeHtml = rawToRelativeUrls(
          config.owner,
          config.repo,
          config.branch,
          withRelativeMd,
        );
        const withOutputPrefixInMd = rewriteMarkdownImagesSync(
          withRelativeHtml,
          (url) => swapPrefix(url, mediaConfig.input, mediaConfig.output),
        );
        return htmlSwapPrefix(
          withOutputPrefixInMd,
          mediaConfig.input,
          mediaConfig.output,
        );
      },
      [config, format, mediaConfig, toCanonicalImageUrl],
    );

    useEffect(() => {
      editorValueRef.current = editorValue;
    }, [editorValue]);

    useEffect(() => {
      onChangeRef.current = onChange;
    }, [onChange]);

    useEffect(() => {
      modeRef.current = mode;
    }, [mode]);

    useEffect(() => {
      setSourceValue(canonicalValue);
    }, [canonicalValue]);

    useEffect(() => {
      if (mode !== "editor") return;
      if (skipNextSourceToEditorForCanonicalRef.current === canonicalValue) {
        skipNextSourceToEditorForCanonicalRef.current = null;
        return;
      }
      const currentSeq = ++transformSeqRef.current;
      setIsTransforming(true);

      void sourceToEditor(canonicalValue)
        .then((displayValue) => {
          if (currentSeq !== transformSeqRef.current) return;
          setEditorValue(displayValue);
          syncedEditorValueRef.current = displayValue;
          editorDirtyRef.current = false;
          setHasHydratedEditor(true);
        })
        .finally(() => {
          if (currentSeq === transformSeqRef.current) {
            setIsTransforming(false);
          }
        });
    }, [canonicalValue, mode, sourceToEditor]);

    const syncEditorToSource = useCallback(async () => {
      if (!editorDirtyRef.current) return;
      const synced = editorValueRef.current;
      const canonical = await editorToSource(synced);
      setSourceValue(canonical);
      skipNextSourceToEditorForCanonicalRef.current = canonical;
      if (name) {
        form.setValue(name, canonical, {
          shouldDirty: true,
          shouldTouch: true,
          shouldValidate: false,
        });
      } else {
        onChangeRef.current(canonical);
      }
      // Typed more while this ran: stay dirty so the next sync picks it up.
      if (editorValueRef.current === synced) editorDirtyRef.current = false;
    }, [editorToSource, form, name]);

    // Keep the form (and so the live preview) up to date while typing.
    const previewSyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const schedulePreviewSync = useCallback(() => {
      if (previewSyncTimerRef.current) clearTimeout(previewSyncTimerRef.current);
      previewSyncTimerRef.current = setTimeout(() => {
        previewSyncTimerRef.current = null;
        // A photo that is still uploading has a temporary address; wait for the real one.
        if (modeRef.current === "editor" && pendingUploadsRef.current === 0) void syncEditorToSource();
      }, PREVIEW_SYNC_DELAY_MS);
    }, [syncEditorToSource]);
    useEffect(
      () => () => {
        if (previewSyncTimerRef.current) clearTimeout(previewSyncTimerRef.current);
      },
      [],
    );

    useEffect(() => {
      if (!registerBeforeSubmitHook || !name) {
        return;
      }
      const key = `rich-text:${name}`;
      return registerBeforeSubmitHook(key, async () => {
        if (modeRef.current !== "editor") return;
        await syncEditorToSource();
      });
    }, [name, registerBeforeSubmitHook, syncEditorToSource]);

    const handleSwitchToEditor = useCallback(async () => {
      if (pendingUploads > 0) return;
      if (mode === "editor") return;
      setMode("editor");
      const currentSeq = ++transformSeqRef.current;
      setIsTransforming(true);
      try {
        const displayValue = await sourceToEditor(sourceValue);
        if (currentSeq === transformSeqRef.current) {
          setEditorValue(displayValue);
          syncedEditorValueRef.current = displayValue;
          editorDirtyRef.current = false;
        }
      } finally {
        if (currentSeq === transformSeqRef.current) {
          setIsTransforming(false);
        }
      }
    }, [mode, pendingUploads, sourceToEditor, sourceValue]);

    const handleSwitchToSource = useCallback(async () => {
      if (pendingUploads > 0) return;
      if (mode === "source") return;
      const currentSeq = ++transformSeqRef.current;
      setIsTransforming(true);
      try {
        await syncEditorToSource();
        if (currentSeq === transformSeqRef.current) {
          setMode("source");
        }
      } finally {
        if (currentSeq === transformSeqRef.current) {
          setIsTransforming(false);
        }
      }
    }, [mode, pendingUploads, syncEditorToSource]);

    const resolvePendingImageSelection = useCallback(
      (result: { kind: "url"; src: string } | null) => {
        const pending = pendingImageSelectionRef.current;
        if (!pending || pending.settled) return;
        pending.settled = true;
        pendingImageSelectionRef.current = null;
        pending.resolve(result);
      },
      [],
    );

    const handleRequestImage = useCallback(
      async (context: ImagePickerContext) => {
        if (!mediaConfig) return null;
        if (
          pendingImageSelectionRef.current &&
          !pendingImageSelectionRef.current.settled
        ) {
          resolvePendingImageSelection(null);
        }

        return new Promise<{ kind: "url"; src: string } | null>((resolve) => {
          context.editor.commands.blur();
          pendingImageSelectionRef.current = {
            context,
            resolve,
            settled: false,
          };
          requestAnimationFrame(() => {
            mediaDialogRef.current?.open();
          });
        });
      },
      [mediaConfig, resolvePendingImageSelection],
    );

    const handleMediaSubmit = useCallback(
      async (images: string[]) => {
        if (!images.length) {
          resolvePendingImageSelection(null);
          return;
        }
        imageSubmitInFlightRef.current = true;
        try {
          const pending = pendingImageSelectionRef.current;
          const sources = await Promise.all(
            images.map((image) => toDisplayImageUrl(image)),
          );

          if (images.length === 1 || !pending?.context) {
            resolvePendingImageSelection({ kind: "url", src: sources[0] });
            return;
          }

          const content = sources.map((src) => ({
            type: "image",
            attrs: { src },
          }));

          pending.context.editor.chain().focus().insertContent(content).run();
          resolvePendingImageSelection(null);
        } finally {
          imageSubmitInFlightRef.current = false;
        }
      },
      [resolvePendingImageSelection, toDisplayImageUrl],
    );

    const handleSourceChange = useCallback(
      (nextValue: string) => {
        setSourceValue(nextValue);
        onChange(nextValue);
        onChangeRegistered?.();
      },
      [onChange, onChangeRegistered],
    );

    const handleUploadImage = useCallback(
      async (file: File) => {
        if (!config || !mediaConfig) return null;

        const extension = getFileExtension(file.name);
        if (
          allowedExtensions.length > 0 &&
          !allowedExtensions.includes(extension)
        ) {
          throw new Error(
            `Invalid file extension ".${extension}". Allowed: ${allowedExtensions
              .map((item) => `.${item}`)
              .join(", ")}`,
          );
        }

        const smallFile = await shrinkImage(file);
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result ?? ""));
          reader.onerror = () =>
            reject(new Error("Failed to read image file."));
          reader.readAsDataURL(smallFile);
        });
        const content = dataUrl.replace(/^(.+,)/, "");
        const uploadFilename = getUploadFileName(
          file.name,
          options.rename ?? mediaConfig.rename,
        );
        const targetPath = joinPathSegments([
          rootPath ?? mediaConfig.input,
          uploadFilename,
        ]);

        const response = await fetch(
          `/api/${config.owner}/${config.repo}/${encodeURIComponent(config.branch)}/files/${encodeURIComponent(targetPath)}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              type: "media",
              name: mediaConfig.name,
              content,
            }),
          },
        );
        if (!response.ok) {
          throw new Error(
            `Failed to upload file: ${response.status} ${response.statusText}`,
          );
        }

        const payload = (await response.json()) as ApiResponse<FileSaveData>;
        if (payload.status !== "success") {
          throw new Error(payload.message);
        }

        const uploadedPath = payload.data.path || targetPath;
        const src = await toDisplayImageUrl(uploadedPath);
        return {
          src,
          alt: file.name,
        };
      },
      [
        allowedExtensions,
        config,
        mediaConfig,
        options.rename,
        rootPath,
        toDisplayImageUrl,
      ],
    );

    const triggerClass = cn(
      "relative inline-flex h-[calc(100%-1px)] items-center justify-center whitespace-nowrap border border-transparent px-2 text-xs text-foreground/60 transition-all",
      "hover:text-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-1 focus-visible:outline-ring",
      "disabled:pointer-events-none disabled:opacity-50",
      "dark:text-muted-foreground dark:hover:text-foreground",
    );

    const switcherNode = (
      <div className="inline-flex h-6 w-fit items-center justify-center rounded-md bg-muted p-0.5 text-muted-foreground">
        <button
          type="button"
          className={cn(
            triggerClass,
            "rounded-sm",
            mode === "editor" &&
              "bg-background text-foreground dark:border-input dark:bg-input/30 dark:text-foreground",
          )}
          onClick={() => void handleSwitchToEditor()}
          disabled={isReadonly || isTransforming || pendingUploads > 0}
          data-active={mode === "editor" ? "true" : undefined}
        >
          Editor
        </button>
        <button
          type="button"
          className={cn(
            triggerClass,
            "rounded-sm",
            mode === "source" &&
              "bg-background text-foreground dark:border-input dark:bg-input/30 dark:text-foreground",
          )}
          onClick={() => void handleSwitchToSource()}
          disabled={isReadonly || isTransforming || pendingUploads > 0}
          data-active={mode === "source" ? "true" : undefined}
        >
          Source
        </button>
      </div>
    );

    // Webstudio writing help ("Schrijfhulp"), see components/ai-help.tsx.
    const aiNode = options.ai === false || !name ? null : (
      <AiHelpButton
        name={name}
        field={field}
        format={format}
        disabled={isTransforming || pendingUploads > 0}
        getText={async () => {
          if (modeRef.current === "source") return sourceValue;
          await syncEditorToSource();
          return String(form.getValues(name) ?? "");
        }}
        apply={(text) => {
          setSourceValue(text);
          form.setValue(name, text, { shouldDirty: true, shouldTouch: true, shouldValidate: false });
          onChangeRegistered?.();
        }}
      />
    );
    const headerNode = (aiNode || showSwitcher) ? (
      <div className="flex items-center gap-1">
        {aiNode}
        {showSwitcher && switcherNode}
      </div>
    ) : null;

    return (
      <div className="space-y-2">
        {headerNode && !labelSlotEl && (
          <div className="flex items-center justify-end">{headerNode}</div>
        )}
        {headerNode && labelSlotEl && createPortal(headerNode, labelSlotEl)}

        {mode === "editor" ? (
          !hasHydratedEditor && isTransforming ? (
            <Skeleton className="h-40 w-full rounded-md" />
          ) : (
            <Editor
              value={editorValue}
              onChange={(nextValue) => {
                if (nextValue === syncedEditorValueRef.current) return;
                // An empty text becomes an empty paragraph in the editor: not a change.
                if (isBlankEditorValue(nextValue) && isBlankEditorValue(syncedEditorValueRef.current)) return;
                if (!editorDirtyRef.current && name) {
                  // Mark field dirty immediately without running full source/editor transforms on every keystroke.
                  const currentValue = form.getValues(name);
                  form.setValue(name, currentValue, {
                    shouldDirty: true,
                    shouldTouch: true,
                    shouldValidate: false,
                  });
                }
                editorDirtyRef.current = true;
                syncedEditorValueRef.current = nextValue;
                setEditorValue(nextValue);
                onChangeRegistered?.();
                schedulePreviewSync();
              }}
              format={format}
              className="cn-editor"
              enableImages={Boolean(mediaConfig)}
              enableImagePasteDrop={Boolean(mediaConfig)}
              onUploadImage={mediaConfig ? handleUploadImage : undefined}
              onRequestImage={mediaConfig ? handleRequestImage : undefined}
              onPendingUploadsChange={setPendingUploads}
              disabled={isReadonly}
              toolbar={simpleToolbar}
              textStyles={textStyles}
              pages={sitePages}
              placeholder={toolbar ? (options.placeholder ?? t("Type your text here.")) : undefined}
            />
          )
        ) : (
          <Textarea
            value={sourceValue}
            onChange={(event) => handleSourceChange(event.target.value)}
            className="font-mono min-h-40"
            spellCheck={false}
            readOnly={isReadonly}
          />
        )}

        {mediaConfig && (
          <MediaDialog
            ref={mediaDialogRef}
            media={mediaConfig.name}
            initialPath={rootPath}
            extensions={allowedExtensions}
            onSubmit={handleMediaSubmit}
            onOpenChange={(open) => {
              if (!open && !imageSubmitInFlightRef.current) {
                resolvePendingImageSelection(null);
              }
            }}
          />
        )}
      </div>
    );
  },
);

EditComponent.displayName = "EditComponent";

export { EditComponent };
