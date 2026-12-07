import { normalizePath } from "@/lib/utils/file";

/**
 * True when `path` belongs to this content or media item: the file itself for a
 * single file, or something inside the folder for a collection or media folder.
 * (A plain "starts with" would let "content/nieuws" also match "content/nieuwsbrief".)
 */
const isPathInSchema = (
  path: string,
  schema: { type?: string; path?: string; input?: string } | null | undefined,
  kind: "content" | "media" = "content",
): boolean => {
  if (!schema) return false;
  const target = normalizePath(path || "");
  const base = normalizePath((kind === "media" ? schema.input : schema.path) || "");
  if (kind === "content" && schema.type === "file") return target === base;
  if (target.split("/").includes("..")) return false;
  return base === "" || target === base || target.startsWith(`${base}/`);
};

export { isPathInSchema };
