"use client";

import { useRef, cloneElement, useMemo, useCallback, createContext, useContext, useState } from "react";
import { useConfig } from "@/contexts/config-context";
import { getUploadFileName, joinPathSegments } from "@/lib/utils/file";
import { toast } from "sonner";
import { getSchemaByName } from "@/lib/schema";
import { cn } from "@/lib/utils";
import { requireApiSuccess } from "@/lib/api-client";
import type { FileSaveData } from "@/types/api";
import { t } from "@/lib/i18n";
import { shrinkImage } from "@/lib/image-resize";
import { isConceptBranch } from "@/lib/concept";
import { announceSaved } from "@/components/repo/publish-bar";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

// Webstudio: what to do when a photo with the same name already exists.
type ConflictChoice = "replace" | "keep" | "skip";

type ConflictQuestion = {
  name: string;
  more: boolean;
  resolve: (answer: { choice: ConflictChoice; forAll: boolean }) => void;
};

class FileExistsError extends Error {}

interface MediaUploadContextValue {
  handleFiles: (files: File[]) => Promise<void>;
  accept?: string;
  multiple?: boolean;
  disabled?: boolean;
}

const MediaUploadContext = createContext<MediaUploadContextValue | null>(null);

interface MediaUploadProps {
  children: React.ReactNode;
  path?: string;
  onUpload?: (entry: FileSaveData) => void;
  media?: string;
  extensions?: string[];
  multiple?: boolean;
  rename?: boolean | "safe" | "random";
  disabled?: boolean;
}

interface MediaUploadTriggerProps {
  children: React.ReactElement<{ onClick?: () => void }>;
  /** Open the camera straight away (phones and tablets). */
  capture?: "environment" | "user";
}

interface MediaUploadDropZoneProps {
  children: React.ReactNode;
  className?: string;
}

// A photo taken with an iPhone's camera arrives as "image.jpg", every time.
// Give such photos a name with the date, so they don't all look the same.
const GENERIC_PHOTO_NAME = /^(image|photo|foto|bild)\.(jpe?g|png|heic|heif|webp)$/i;
const withPhotoName = (file: File): File => {
  if (!GENERIC_PHOTO_NAME.test(file.name)) return file;
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, "0");
  const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  const extension = file.name.split(".").pop()!.toLowerCase();
  return new File([file], `foto-${stamp}.${extension}`, { type: file.type, lastModified: file.lastModified });
};

function MediaUploadRoot({ children, path, onUpload, media, extensions, multiple, rename, disabled = false }: MediaUploadProps) {
  const { config } = useConfig();
  if (!config) throw new Error(`Configuration not found.`);

  const configMedia = useMemo(() => 
    media
      ? getSchemaByName(config.object, media, "media")
      : config.object.media[0],
    [media, config.object]
  );

  const accept = useMemo(() => {
    if (!configMedia?.extensions && !extensions) return undefined;
    
    const allowedExtensions = extensions 
      ? configMedia?.extensions
        ? extensions.filter(ext => configMedia.extensions.includes(ext))
        : extensions
      : configMedia?.extensions;

    return allowedExtensions?.length > 0
      ? allowedExtensions.map((extension: string) => `.${extension}`).join(",")
      : undefined;
  }, [extensions, configMedia?.extensions]);

  const [question, setQuestion] = useState<ConflictQuestion | null>(null);
  const [forAllChecked, setForAllChecked] = useState(false);

  const ask = useCallback((name: string, more: boolean) => (
    new Promise<{ choice: ConflictChoice; forAll: boolean }>((resolve) => {
      setForAllChecked(false);
      setQuestion({ name, more, resolve });
    })
  ), []);

  const answer = useCallback((choice: ConflictChoice) => {
    setQuestion((current) => {
      current?.resolve({ choice, forAll: forAllChecked });
      return null;
    });
  }, [forAllChecked]);

  const handleFiles = useCallback(async (files: File[]) => {
    // A choice made with "Doe dit ook voor de andere foto's".
    let rememberedChoice: ConflictChoice | null = null;

    for (let index = 0; index < files.length; index++) {
      const originalFile = withPhotoName(files[index]);
      const uploadFilename = getUploadFileName(
        originalFile.name,
        rename ?? configMedia?.rename,
      );
      const fullPath = joinPathSegments([path ?? "", uploadFilename]);

      try {
        const file = await shrinkImage(originalFile);
        const content = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => {
            const base64Content = (reader.result as string).replace(/^(.+,)/, "");
            resolve(base64Content);
          };
          reader.onerror = () => reject(new Error("Failed to read file"));
          reader.readAsDataURL(file);
        });

        const send = async (onConflict: "error" | "replace" | "rename") => {
          const response = await fetch(`/api/${config.owner}/${config.repo}/${encodeURIComponent(config.branch)}/files/${encodeURIComponent(fullPath)}`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              type: "media",
              name: configMedia.name,
              content,
              onConflict,
            }),
          });
          if (onConflict === "error" && response.status === 409) {
            const payload = await response.clone().json().catch(() => null);
            if (typeof payload?.message === "string" && payload.message.includes("already exists")) {
              throw new FileExistsError(payload.message);
            }
          }
          const data = await requireApiSuccess<any>(response, "Failed to upload file");
          return data.data as FileSaveData;
        };

        const upload = async (onConflict: "error" | "replace" | "rename") => {
          const toastId = toast.loading(t("Uploading {name}", { name: originalFile.name }));
          try {
            const saved = await send(onConflict);
            toast.success(
              onConflict === "replace"
                ? t("Replaced {name}", { name: originalFile.name })
                : t("Uploaded {name}", { name: originalFile.name }),
              { id: toastId },
            );
            return saved;
          } catch (error) {
            // Same name: no red message, the question comes next.
            if (error instanceof FileExistsError) toast.dismiss(toastId);
            else toast.error(error instanceof Error ? error.message : t("Upload failed"), { id: toastId });
            throw error;
          }
        };

        let saved: FileSaveData | null = null;
        if (rememberedChoice === "skip") continue;
        try {
          saved = await upload(rememberedChoice === "replace" ? "replace" : rememberedChoice === "keep" ? "rename" : "error");
        } catch (error) {
          if (!(error instanceof FileExistsError)) throw error;
          const { choice, forAll } = await ask(uploadFilename, index < files.length - 1);
          if (forAll) rememberedChoice = choice;
          if (choice === "skip") continue;
          saved = await upload(choice === "replace" ? "replace" : "rename");
        }

        if (saved) {
          onUpload?.(saved);
          if (isConceptBranch(config.branch)) announceSaved();
        }
      } catch (error) {
        // The toast already told what went wrong; go on with the next file.
        console.error(error);
      }
    }
  }, [config, path, configMedia?.name, configMedia?.rename, onUpload, rename, ask]);

  const contextValue = useMemo(() => ({
    handleFiles,
    accept,
    multiple,
    disabled,
  }), [handleFiles, accept, multiple, disabled]);

  return (
    <MediaUploadContext.Provider value={contextValue}>
      {children}
      <Dialog open={question !== null} onOpenChange={(open) => { if (!open) answer("skip"); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("This photo already exists")}</DialogTitle>
            <DialogDescription>
              {t("There is already a file called {name}. What do you want to do?", { name: question?.name ?? "" })}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 text-sm text-muted-foreground">
            <p>{t("Replace: the new photo takes its place everywhere on your website.")}</p>
            <p>{t("Keep both: the new photo gets a number behind its name.")}</p>
          </div>
          {question?.more && (
            <label className="flex items-center gap-2 text-sm">
              <Checkbox checked={forAllChecked} onCheckedChange={(checked) => setForAllChecked(checked === true)} />
              {t("Do the same for the other photos")}
            </label>
          )}
          <DialogFooter className="gap-2 sm:gap-2">
            <Button variant="ghost" onClick={() => answer("skip")}>{t("Skip")}</Button>
            <Button variant="outline" onClick={() => answer("keep")}>{t("Keep both")}</Button>
            <Button onClick={() => answer("replace")}>{t("Replace")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </MediaUploadContext.Provider>
  );
}

function MediaUploadTrigger({ children, capture }: MediaUploadTriggerProps) {
  const context = useContext(MediaUploadContext);
  if (!context) throw new Error("MediaUploadTrigger must be used within a MediaUpload component");
  
  const fileInputRef = useRef<HTMLInputElement>(null);

  const filterAcceptedFiles = useCallback((files: File[]) => {
    const acceptedExtensions = context.accept?.split(",").map((ext) => ext.trim().toLowerCase());
    if (!acceptedExtensions?.length) return files;

    const validFiles = files.filter((file) => {
      const ext = `.${file.name.split(".").pop()?.toLowerCase()}`;
      return acceptedExtensions.includes(ext);
    });

    if (validFiles.length === 0) {
      toast.error(`Invalid file type. Allowed: ${context.accept}`);
      return [];
    }

    if (validFiles.length !== files.length) {
      toast.error(`Some files were skipped. Allowed: ${context.accept}`);
    }

    return validFiles;
  }, [context.accept]);

  const handleClick = useCallback(() => {
    if (context.disabled) return;
    fileInputRef.current?.click();
  }, [context.disabled]);

  const handleFileInput = useCallback((event: React.ChangeEvent<HTMLInputElement>) => {
    if (context.disabled) return;
    const files = event.target.files;
    if (!files || files.length === 0) return;

    const validFiles = filterAcceptedFiles(Array.from(files));
    if (validFiles.length === 0) return;

    context.handleFiles(validFiles);
    // Let the same photo be picked again later.
    event.target.value = "";
  }, [context, filterAcceptedFiles]);

  return (
    <>
      <input
        type="file"
        ref={fileInputRef}
        onChange={handleFileInput}
        accept={capture ? "image/*" : context.accept}
        capture={capture}
        multiple={capture ? false : context.multiple}
        hidden
      />
      {cloneElement(children, { onClick: handleClick })}
    </>
  );
}

function MediaUploadDropZone({ children, className }: MediaUploadDropZoneProps) {
  const context = useContext(MediaUploadContext);
  if (!context) throw new Error("MediaUploadDropZone must be used within a MediaUpload component");
  
  const [isDragging, setIsDragging] = useState(false);

  const filterAcceptedFiles = useCallback((files: File[]) => {
    const acceptedExtensions = context.accept?.split(",").map((ext) => ext.trim().toLowerCase());
    if (!acceptedExtensions?.length) return files;

    const validFiles = files.filter((file) => {
      const ext = `.${file.name.split(".").pop()?.toLowerCase()}`;
      return acceptedExtensions.includes(ext);
    });

    if (validFiles.length === 0) {
      toast.error(`Invalid file type. Allowed: ${context.accept}`);
      return [];
    }

    if (validFiles.length !== files.length) {
      toast.error(`Some files were skipped. Allowed: ${context.accept}`);
    }

    return validFiles;
  }, [context.accept]);

  const handleDragOver = useCallback((e: React.DragEvent) => {
    if (context.disabled) return;
    e.preventDefault();
    setIsDragging(true);
  }, [context.disabled]);

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    if (context.disabled) return;
    e.preventDefault();
    setIsDragging(false);
  }, [context.disabled]);

  const handleDrop = useCallback((e: React.DragEvent) => {
    if (context.disabled) return;
    e.preventDefault();
    setIsDragging(false);
    
    const files = e.dataTransfer.files;
    if (!files || files.length === 0) return;

    const validFiles = filterAcceptedFiles(Array.from(files));
    if (validFiles.length === 0) return;

    context.handleFiles(validFiles);
  }, [context, filterAcceptedFiles]);

  return (
    <div
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className={cn("relative", className)}
    >
      {children}
      {!context.disabled && isDragging && (
        <div className="absolute inset-0 bg-primary/10 rounded-lg flex items-center justify-center">
          <p className="text-sm text-foreground font-medium bg-background rounded-full px-3 py-1">
            {t("Drop files here to upload")}
          </p>
        </div>
      )}
    </div>
  );
}

export const MediaUpload = Object.assign(MediaUploadRoot, {
  Trigger: MediaUploadTrigger,
  DropZone: MediaUploadDropZone,
});
