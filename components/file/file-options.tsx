"use client";

import { useEffect, useMemo, useState } from "react";
import { useConfig } from "@/contexts/config-context";
import { useIsBuilderView } from "@/lib/client-view";
import { getParentPath, getRelativePath, joinPathSegments, normalizePath } from "@/lib/utils/file";
import { getSchemaByName } from "@/lib/schema";
import { requireApiSuccess } from "@/lib/api-client";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { toast } from "sonner";
import { t } from "@/lib/i18n";
import { ArrowUpRight } from "lucide-react";
import { FileRename } from "@/components/file/file-rename";
import Link from "next/link";

export function FileOptions({
  path,
  sha,
  type,
  name,
  canDelete,
  canRename,
  portalProps,
  onDelete,
  onRename,
  duplicateHref,
  children
}: {
  path: string;
  sha: string;
  type: "collection" | "file" | "media" | "settings";
  name?: string;
  canDelete?: boolean;
  canRename?: boolean;
  portalProps?: any;
  onDelete?: (path: string) => void;
  onRename?: (path: string, newPath: string) => void;
  /** Webstudio: "Dupliceren" opens a new entry filled with this one. */
  duplicateHref?: string;
  children: React.ReactNode;
}) {
  const { config } = useConfig();
  const builderView = useIsBuilderView();
  if (!config) throw new Error(`Configuration not found.`);

  const normalizedPath = useMemo(() => normalizePath(path), [path]);
  const rootPath = useMemo(() => {
    if (type === "media" && name) {
      const schema = getSchemaByName(config.object, name, "media");
      return schema?.input || getParentPath(path);
    }
    if ((type === "collection" || type === "file") && name) {
      const schema = getSchemaByName(config.object, name);
      return schema?.path || getParentPath(path);
    }
    return getParentPath(path);
  }, [type, name, config.object, path]);
  const relativePath = useMemo(() => getRelativePath(normalizedPath, rootPath), [normalizedPath, rootPath]);
  const showRename = type !== "settings" && type !== "file" && canRename !== false;
  const showDelete = type !== "settings" && canDelete !== false;

  const [newPath, setNewPath] = useState(relativePath);
  const [isRenameOpen, setIsRenameOpen] = useState(false);
  const [isDeleteOpen, setIsDeleteOpen] = useState(false);
  // Webstudio: before a photo is deleted, show where it is still used.
  const [usedIn, setUsedIn] = useState<string[] | null>(null);

  useEffect(() => {
    if (!isDeleteOpen || type !== "media") return;
    let cancelled = false;
    setUsedIn(null);
    const params = new URLSearchParams({ path: normalizedPath });
    if (name) params.set("name", name);
    fetch(`/api/${config.owner}/${config.repo}/${encodeURIComponent(config.branch)}/media-usage?${params.toString()}`)
      .then((response) => requireApiSuccess<any>(response, "Failed to check photo"))
      .then((data) => { if (!cancelled) setUsedIn(Array.isArray(data?.data?.usedIn) ? data.data.usedIn : []); })
      .catch(() => { if (!cancelled) setUsedIn([]); });
    return () => { cancelled = true; };
  }, [isDeleteOpen, type, normalizedPath, name, config.owner, config.repo, config.branch]);

  const handleConfirmDelete = async () => {
    try {
      const deletePromise = new Promise(async (resolve, reject) => {
        try {
          const params = new URLSearchParams({ 
            sha,
            type: (type === "collection" || type === "file") ? "content" : type
          });
          if (name) params.set("name", name);

          const response = await fetch(`/api/${config.owner}/${config.repo}/${encodeURIComponent(config.branch)}/files/${encodeURIComponent(normalizedPath)}?${params.toString()}`, {
            method: "DELETE",
          });

          const data = await requireApiSuccess<any>(response, "Failed to delete file");

          resolve(data);
        } catch (error) {
          reject(error);
        }
      });

      toast.promise(deletePromise, {
        loading: t("Deleting {name}...", { name: path.split("/").pop() || path }),
        success: (data: any) => {
          if (onDelete) onDelete(path);
          return data.message;
        },
        error: (error: any) => error.message,
      });
    } catch (error) {
      console.error(error);
    }
  };
  
  return (
    <>
      <AlertDialog open={isDeleteOpen} onOpenChange={setIsDeleteOpen}>
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            {children}
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" portalProps={portalProps}>
            {duplicateHref ? (
              <DropdownMenuItem asChild>
                <Link href={duplicateHref}>{t("Duplicate")}</Link>
              </DropdownMenuItem>
            ) : null}
            {/* Clients never see GitHub. */}
            {builderView ? (
              <DropdownMenuItem asChild>
                <a href={`https://github.com/${config.owner}/${config.repo}/blob/${encodeURIComponent(config.branch)}/${path}`} target="_blank">
                  {t("View on GitHub")}
                  <ArrowUpRight className="size-3 text-muted-foreground ml-auto" />
                </a>
              </DropdownMenuItem>
            ) : null}
            {(showRename || showDelete)
              ? <>
                  {builderView || duplicateHref ? <DropdownMenuSeparator /> : null}
                  {showRename &&
                    <DropdownMenuItem onSelect={() => setIsRenameOpen(true)}>
                      {t("Rename")}
                    </DropdownMenuItem>
                  }
                  {showDelete && (
                    <AlertDialogTrigger asChild>
                      <DropdownMenuItem variant="destructive">
                        {t("Delete")}
                      </DropdownMenuItem>
                    </AlertDialogTrigger>
                  )}
                </>
              : null
            }
          </DropdownMenuContent>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{t("Are you sure you want to delete this?")}</AlertDialogTitle>
              <AlertDialogDescription>{t("\"{name}\" will be deleted for good.", { name: path.split("/").pop() || path })}</AlertDialogDescription>
              {type === "media" && usedIn === null ? (
                <p className="text-sm text-muted-foreground">{t("Checking where this photo is used...")}</p>
              ) : null}
              {type === "media" && usedIn && usedIn.length > 0 ? (
                <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100">
                  <p className="font-medium">{t("This photo is still on your website:")}</p>
                  <ul className="mt-1 list-disc pl-5">
                    {usedIn.map((item) => <li key={item}>{item}</li>)}
                  </ul>
                  <p className="mt-1">{t("If you delete it, that spot stays empty. Replace the photo there first.")}</p>
                </div>
              ) : null}
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>{t("Cancel")}</AlertDialogCancel>
              <AlertDialogAction onClick={handleConfirmDelete}>{type === "media" && usedIn && usedIn.length > 0 ? t("Delete anyway") : t("Delete")}</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </DropdownMenu>
      </AlertDialog>

      {showRename &&
        <FileRename
          isOpen={isRenameOpen}
          onOpenChange={setIsRenameOpen}
          path={path}
          type={type}
          sha={sha}
          name={name}
          onRename={onRename}
        />
      }
    </>
  );
}
