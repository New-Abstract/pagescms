/**
 * Keep the file cache in step with changes made through the CMS or pushed to
 * GitHub. Reading lives in github-cache-read.ts, branch heads and repository
 * snapshots in github-cache-branch.ts; both are re-exported here.
 */

import { db } from "@/db";
import { eq, and, inArray, sql } from "drizzle-orm";
import { cacheFileMetaTable, cacheFileTable } from "@/db/schema";
import { createOctokitInstance } from "@/lib/utils/octokit";
import { getParentPath } from "@/lib/utils/file";
import { upsertCacheFileMeta } from "@/lib/github-cache-meta";
import {
  BRANCH_CACHE_SCOPE,
  claimFolderScopes,
  getFolderPathsForChanges,
  getFolderScope,
  invalidateFolderScopes,
  markFolderScopeError,
  upsertScopedMeta,
} from "@/lib/github-cache-folders";
import path from "path";
import {
  ensureFileCacheFreshness,
  getBranchHeadInfo,
  getBranchHeadSha,
  getRepoSnapshot,
  setBranchHeadSha,
} from "@/lib/github-cache-branch";
import { getCollectionCache, getMediaCache } from "@/lib/github-cache-read";

type FileChange = {
  path: string;
  sha: string;
};

type FileOperation = {
  type: 'add' | 'modify' | 'delete' | 'rename';
  path: string;
  newPath?: string;
  sha?: string;
  content?: string;
  size?: number;
  downloadUrl?: string;
  commit?: {
    sha: string;
    timestamp: number;
  };
};

type FolderContext = "collection" | "media";

const getDirectFolderPaths = (filePaths: string[]) =>
  Array.from(new Set(filePaths.map((filePath) => getParentPath(filePath))));

const getVerifiedDirectFolderContexts = async (
  owner: string,
  repo: string,
  branch: string,
  folderPaths: string[],
): Promise<Map<string, FolderContext>> => {
  const uniqueFolderPaths = Array.from(new Set(folderPaths));
  if (uniqueFolderPaths.length === 0) return new Map();

  const metas = await db.query.cacheFileMetaTable.findMany({
    where: and(
      sql`lower(${cacheFileMetaTable.owner}) = lower(${owner})`,
      sql`lower(${cacheFileMetaTable.repo}) = lower(${repo})`,
      eq(cacheFileMetaTable.branch, branch),
      inArray(cacheFileMetaTable.path, uniqueFolderPaths),
      inArray(cacheFileMetaTable.context, ["collection", "media"]),
      eq(cacheFileMetaTable.status, "ok"),
      sql`${cacheFileMetaTable.commitSha} is not null`,
    ),
    columns: {
      path: true,
      context: true,
    },
  });

  const contextMap = new Map<string, FolderContext>();
  for (const meta of metas) {
    if (meta.context === "collection" || meta.context === "media") {
      contextMap.set(meta.path, meta.context);
    }
  }

  return contextMap;
};

const finalizePatchedFolderMetas = async (
  owner: string,
  repo: string,
  branch: string,
  contextByPath: Map<string, FolderContext>,
  commit: { sha: string; timestamp: number } | undefined,
  failedPaths: Set<string>,
) => {
  if (!commit || contextByPath.size === 0) return new Set<string>();

  const candidatePaths = Array.from(contextByPath.keys()).filter((folderPath) => !failedPaths.has(folderPath));
  if (candidatePaths.length === 0) return new Set<string>();

  const remainingRows = await db
    .selectDistinct({ parentPath: cacheFileTable.parentPath })
    .from(cacheFileTable)
    .where(
      and(
        eq(cacheFileTable.owner, owner.toLowerCase()),
        eq(cacheFileTable.repo, repo.toLowerCase()),
        eq(cacheFileTable.branch, branch),
        inArray(cacheFileTable.parentPath, candidatePaths),
      ),
    );

  const nonEmptyPaths = new Set(remainingRows.map((row) => row.parentPath));
  const keptPaths = candidatePaths.filter((folderPath) => nonEmptyPaths.has(folderPath));

  await Promise.all(
    keptPaths.map((folderPath) =>
      upsertScopedMeta(owner, repo, branch, getFolderScope(contextByPath.get(folderPath)!, folderPath), {
        commitSha: commit.sha,
        commitTimestamp: new Date(commit.timestamp),
        status: "ok",
        error: null,
      }),
    ),
  );

  return new Set(keptPaths);
};

const setBranchCacheToCommit = async (
  owner: string,
  repo: string,
  branch: string,
  commit?: { sha: string; timestamp: number },
) => {
  if (!commit) return;

  await upsertCacheFileMeta(owner, repo, branch, {
    path: BRANCH_CACHE_SCOPE.path,
    context: BRANCH_CACHE_SCOPE.context,
    commitSha: commit.sha,
    commitTimestamp: new Date(commit.timestamp),
    status: "ok",
    error: null,
  });
};


// Bulk update cache entries (removed, modified and added files)
const updateMultipleFilesCache = async (
  owner: string,
  repo: string,
  branch: string,
  removedFiles: Array<{ path: string }>,
  modifiedFiles: Array<FileChange>,
  addedFiles: Array<FileChange>,
  token: string,
  commit?: { sha: string; timestamp: number }
) => {
  const lowerOwner = owner.toLowerCase();
  const lowerRepo = repo.toLowerCase();
  const removedPaths = removedFiles.map(f => f.path);
  const addedPaths = addedFiles.map(f => f.path);
  const changedPaths = [
    ...removedPaths,
    ...modifiedFiles.map((file) => file.path),
    ...addedPaths,
  ];
  const affectedFolderPaths = getFolderPathsForChanges(changedPaths);
  const directFolderPaths = getDirectFolderPaths(changedPaths);
  const verifiedDirectFolderContexts = commit
    ? await getVerifiedDirectFolderContexts(owner, repo, branch, directFolderPaths)
    : new Map<string, FolderContext>();
  const verifiedDirectFolderPaths = Array.from(verifiedDirectFolderContexts.keys());
  const collectionFolderPaths = verifiedDirectFolderPaths.filter(
    (folderPath) => verifiedDirectFolderContexts.get(folderPath) === "collection",
  );
  const mediaFolderPaths = verifiedDirectFolderPaths.filter(
    (folderPath) => verifiedDirectFolderContexts.get(folderPath) === "media",
  );
  const failedDirectFolderPaths = new Set<string>();

  if (verifiedDirectFolderPaths.length > 0) {
    const [claimedCollection, claimedMedia] = await Promise.all([
      collectionFolderPaths.length > 0
        ? claimFolderScopes(owner, repo, branch, "collection", collectionFolderPaths)
        : Promise.resolve(true),
      mediaFolderPaths.length > 0
        ? claimFolderScopes(owner, repo, branch, "media", mediaFolderPaths)
        : Promise.resolve(true),
    ]);

    if (!claimedCollection || !claimedMedia) {
      await invalidateFolderScopes(owner, repo, branch, affectedFolderPaths);
      return;
    }
  }

  // 1. Delete removed 'file' entries in batch for verified folders only.
  const removedPathsToPatch = removedPaths.filter((filePath) =>
    verifiedDirectFolderContexts.has(getParentPath(filePath)),
  );
  if (removedPathsToPatch.length > 0) {
    await db.delete(cacheFileTable).where(
      and(
        eq(cacheFileTable.owner, lowerOwner),
        eq(cacheFileTable.repo, lowerRepo),
        eq(cacheFileTable.branch, branch),
        eq(cacheFileTable.type, 'file'),
        inArray(cacheFileTable.path, removedPathsToPatch)
      )
    );
  }

  // 2. Query existing entries for modified/added files if commit info is available
  let existingFilesMap = new Map<string, typeof cacheFileTable.$inferSelect>();
  const filesToQuery = [...modifiedFiles, ...addedFiles]
    .map((file) => file.path)
    .filter((filePath) => verifiedDirectFolderContexts.has(getParentPath(filePath)));
  if (commit && filesToQuery.length > 0) {
    const existingFiles = await db.query.cacheFileTable.findMany({
      where: and(
        eq(cacheFileTable.owner, lowerOwner),
        eq(cacheFileTable.repo, lowerRepo),
        eq(cacheFileTable.branch, branch),
        inArray(cacheFileTable.path, filesToQuery)
      )
    });
    existingFilesMap = new Map(existingFiles.map(f => [f.path, f]));
  }

  // 3. Determine which files need fetching from GitHub API
  const filesToProcess = [...modifiedFiles, ...addedFiles].filter(file => {
    if (!verifiedDirectFolderContexts.has(getParentPath(file.path))) return false;
    if (!commit) return true; // No commit info—process

    const existingEntry = existingFilesMap.get(file.path);
    if (!existingEntry) return true; // Doesn't exist in cache

    // Skip if cached entry is newer or same commit
    if (existingEntry.commitTimestamp && existingEntry.commitTimestamp.getTime() > commit.timestamp) return false;
    if (existingEntry.commitTimestamp && existingEntry.commitTimestamp.getTime() === commit.timestamp && existingEntry.commitSha === commit.sha) return false;

    return true; // Process otherwise
  });

  // 4. Fetch and Upsert file contents for verified folders only.
  if (filesToProcess.length > 0) {
    const octokit = createOctokitInstance(token);
    const graphqlChunks: FileChange[][] = [];
    const CHUNK_SIZE = 50;

    for (let i = 0; i < filesToProcess.length; i += CHUNK_SIZE) {
      graphqlChunks.push(filesToProcess.slice(i, i + CHUNK_SIZE));
    }

    const upsertPromises: Promise<any>[] = [];

    for (const chunk of graphqlChunks) {
      // Batch GraphQL Query
      const query = `
        query($owner: String!, $repo: String!, ${chunk.map((_, i) => `$exp${i}: String!`).join(', ')}) {
          repository(owner: $owner, name: $repo) {
            ${chunk.map((_, i) => `
              file${i}: object(expression: $exp${i}) {
                ... on Blob { text oid byteSize }
              }
            `).join('\n')}
          }
        }`;
      const variables = {
        owner, repo,
        ...Object.fromEntries(chunk.map((file, i) => [`exp${i}`, `${branch}:${file.path}`]))
      };

      let response: any;
      try {
        response = await octokit.graphql(query, variables);
      } catch (error: any) {
        console.error(`GraphQL query failed for chunk [${chunk.map(f => f.path).join(", ")}]: ${error.message}`);
        chunk.forEach((file) => failedDirectFolderPaths.add(getParentPath(file.path)));
        continue;
      }

      // Prepare Upserts
      for (let i = 0; i < chunk.length; i++) {
        const file = chunk[i];
        const fileData = response.repository[`file${i}`];

        if (!fileData) {
          console.warn(`Skipping cache update for ${file.path}: File data missing from GitHub response.`);
          failedDirectFolderPaths.add(getParentPath(file.path));
          continue;
        }

        const parentPath = getParentPath(file.path);
        const context = verifiedDirectFolderContexts.get(parentPath) ?? 'collection';
        const now = new Date();

        const entryData = {
          context, owner: lowerOwner, repo: lowerRepo, branch,
          path: file.path, parentPath, name: path.basename(file.path),
          type: 'file' as 'file' | 'dir',
          content: context === 'collection' ? fileData.text : null,
          sha: fileData.oid, size: fileData.byteSize, downloadUrl: null,
          updatedAt: now,
          commitSha: commit?.sha ?? null, commitTimestamp: commit?.timestamp ? new Date(commit.timestamp) : null
        };

        upsertPromises.push(
          db.insert(cacheFileTable)
            .values(entryData)
            .onConflictDoUpdate({
              target: [cacheFileTable.owner, cacheFileTable.repo, cacheFileTable.branch, cacheFileTable.path],
              set: { ...entryData, id: undefined } // Exclude id on update
            })
        );
      }
    }
    // Wait for all upserts to settle before updating parents
    await Promise.all(upsertPromises);
  }

  const preservedDirectFolderPaths = await finalizePatchedFolderMetas(
    owner,
    repo,
    branch,
    verifiedDirectFolderContexts,
    commit,
    failedDirectFolderPaths,
  );

  await setBranchCacheToCommit(owner, repo, branch, commit);

  const invalidatedPaths = affectedFolderPaths.filter(
    (folderPath) => !preservedDirectFolderPaths.has(folderPath),
  );

  if (invalidatedPaths.length > 0) {
    await invalidateFolderScopes(owner, repo, branch, invalidatedPaths);
  }
};

// Update the cache for an individual file (add, modify, delete, rename).
const updateFileCache = async (
  context: string,
  owner: string,
  repo: string,
  branch: string,
  operation: FileOperation
) => {
  const lowerOwner = owner.toLowerCase();
  const lowerRepo = repo.toLowerCase();
  const folderContext = context === "media" ? "media" : "collection";
  const changedPaths = operation.type === "rename" && operation.newPath
    ? [operation.path, operation.newPath]
    : [operation.path];
  const affectedFolderPaths = getFolderPathsForChanges(changedPaths);
  const parentPath = getParentPath(operation.path);
  const newParentPath = operation.type === "rename" && operation.newPath
    ? getParentPath(operation.newPath)
    : parentPath;
  const directFolderPaths = Array.from(new Set([parentPath, newParentPath]));
  const verifiedDirectFolderContexts = operation.commit
    ? await getVerifiedDirectFolderContexts(owner, repo, branch, directFolderPaths)
    : new Map<string, FolderContext>();
  const preservedDirectFolderPaths = new Set<string>();
  const failedDirectFolderPaths = new Set<string>();
  const shouldPreserveSingleFolder = operation.commit && verifiedDirectFolderContexts.has(parentPath);
  const shouldPreserveRename =
    operation.type === "rename" &&
    operation.commit &&
    parentPath === newParentPath &&
    verifiedDirectFolderContexts.has(parentPath);

  const foldersToClaim =
    operation.type === "rename"
      ? (shouldPreserveRename ? [parentPath] : [])
      : (shouldPreserveSingleFolder ? [parentPath] : []);

  if (foldersToClaim.length > 0) {
    const claimed = await claimFolderScopes(
      owner,
      repo,
      branch,
      folderContext,
      foldersToClaim,
    );
    if (!claimed) {
      await invalidateFolderScopes(owner, repo, branch, affectedFolderPaths);
      return;
    }
  }

  try {
    switch (operation.type) {
      case 'delete':
        if (shouldPreserveSingleFolder) {
          await db.delete(cacheFileTable).where(
            and(
              eq(cacheFileTable.owner, lowerOwner), eq(cacheFileTable.repo, lowerRepo), eq(cacheFileTable.branch, branch),
              eq(cacheFileTable.type, 'file'),
              eq(cacheFileTable.path, operation.path)
            )
          );
        }
        break;

      case 'add':
      case 'modify':
        if (operation.content === undefined || !operation.sha) {
          throw new Error('Content and SHA are required for add/modify operations');
        }

        if (shouldPreserveSingleFolder) {
          const now = new Date();
          const entryData = {
            context, owner: lowerOwner, repo: lowerRepo, branch,
            path: operation.path, parentPath, name: path.basename(operation.path),
            type: 'file' as 'file' | 'dir',
            content: context === 'collection' ? operation.content : null,
            sha: operation.sha, size: operation.size, downloadUrl: operation.downloadUrl,
            updatedAt: now,
            commitSha: operation.commit?.sha ?? null, commitTimestamp: operation.commit?.timestamp ? new Date(operation.commit.timestamp) : null
          };

          await db.insert(cacheFileTable)
            .values(entryData)
            .onConflictDoUpdate({
              target: [cacheFileTable.owner, cacheFileTable.repo, cacheFileTable.branch, cacheFileTable.path],
              set: { ...entryData, id: undefined }
            });
        }
        break;

      case 'rename':
        if (!operation.newPath) throw new Error('newPath is required for rename operations');

        if (shouldPreserveRename) {
          const renameNow = new Date();
          const newName = path.basename(operation.newPath);

          await db.update(cacheFileTable)
            .set({
              path: operation.newPath,
              parentPath: newParentPath,
              name: newName,
              downloadUrl: null,
              updatedAt: renameNow,
              commitSha: operation.commit?.sha ?? null,
              commitTimestamp: operation.commit?.timestamp ? new Date(operation.commit.timestamp) : null
            })
            .where(
              and(
                eq(cacheFileTable.owner, lowerOwner), eq(cacheFileTable.repo, lowerRepo), eq(cacheFileTable.branch, branch),
                eq(cacheFileTable.path, operation.path)
              )
            );
        }
        break;
    }
  } catch (error: any) {
    await Promise.all(Array.from(affectedFolderPaths).map((folderPath) =>
      markFolderScopeError(
        owner,
        repo,
        branch,
        folderContext,
        folderPath,
        error?.message ? String(error.message) : "File cache update failed.",
      )
    ));
    throw error;
  }

  if (foldersToClaim.length > 0) {
    const keptPaths = await finalizePatchedFolderMetas(
      owner,
      repo,
      branch,
      verifiedDirectFolderContexts,
      operation.commit,
      failedDirectFolderPaths,
    );
    keptPaths.forEach((folderPath) => preservedDirectFolderPaths.add(folderPath));
  }

  await setBranchCacheToCommit(owner, repo, branch, operation.commit);

  if (affectedFolderPaths.length > 0) {
    const invalidatedPaths = affectedFolderPaths.filter(
      (folderPath) => !preservedDirectFolderPaths.has(folderPath),
    );
    if (invalidatedPaths.length > 0) {
      await invalidateFolderScopes(owner, repo, branch, invalidatedPaths);
    }
  }
};

// Update repository name in all cache entries
const updateFileCacheRepository = async (
  owner: string,
  oldName: string,
  newName: string
) => {
  await db.update(cacheFileTable)
    .set({ repo: newName.toLowerCase() })
    .where(
      and(
        eq(cacheFileTable.owner, owner.toLowerCase()),
        eq(cacheFileTable.repo, oldName.toLowerCase())
      )
    );
};

// Update owner name in all cache entries
const updateFileCacheOwner = async (
  oldOwner: string,
  newOwner: string
) => {
  await db.update(cacheFileTable)
    .set({ owner: newOwner.toLowerCase() })
    .where(
      eq(cacheFileTable.owner, oldOwner.toLowerCase())
    );
};

// Clear file cache entries
const clearFileCache = async (
  owner: string,
  repo?: string,
  branch?: string
) => {
  const conditions = [];
  conditions.push(eq(cacheFileTable.owner, owner.toLowerCase()));
  if (repo) {
    conditions.push(eq(cacheFileTable.repo, repo.toLowerCase()));
    if (branch) conditions.push(eq(cacheFileTable.branch, branch));
  }

  await db.delete(cacheFileTable).where(and(...conditions));
};


export {
  getBranchHeadInfo,
  getBranchHeadSha,
  setBranchHeadSha,
  getRepoSnapshot,
  updateMultipleFilesCache,
  updateFileCache,
  updateFileCacheRepository,
  updateFileCacheOwner,
  clearFileCache,
  getCollectionCache,
  getMediaCache,
  ensureFileCacheFreshness,
};
