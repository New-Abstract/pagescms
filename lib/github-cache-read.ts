/**
 * Read a collection or media folder from the file cache, refreshing it from
 * GitHub when it is missing, expired or no longer matches the branch.
 */

import { db } from "@/db";
import { eq, and, inArray } from "drizzle-orm";
import { cacheFileTable } from "@/db/schema";
import { createOctokitInstance } from "@/lib/utils/octokit";
import {
  fetchCollectionDirectoryEntries,
  fetchMediaDirectoryEntries,
  getFolderScope,
  markFolderScopeError,
  replaceFolderCache,
  upsertScopedMeta,
  waitForScopeAndBranchMeta,
} from "@/lib/github-cache-folders";
import { runInBackground } from "@/lib/request-scope";
import {
  ensureFileCacheFreshness,
  getBranchHeadInfo,
  hasVerifiedFolderSnapshot,
} from "@/lib/github-cache-branch";

const FILE_CACHE_TTL_MIN = process.env.FILE_TTL_MIN || "1440";
const FILE_CACHE_EXPIRY_DISABLED = FILE_CACHE_TTL_MIN === "-1";

// Attempt to get a collection from cache, if not found, fetch from GitHub.
const getCollectionCache = async (
  owner: string,
  repo: string,
  branch: string,
  dirPath : string,
  token: string,
  nodeEntryFilename?: string
) => {
  runInBackground(ensureFileCacheFreshness(owner, repo, branch, token));
  const scope = getFolderScope("collection", dirPath);
  const { scopeMeta: stableMeta, branchMeta } = await waitForScopeAndBranchMeta(
    owner,
    repo,
    branch,
    scope,
  );
  const hasVerifiedSnapshot = hasVerifiedFolderSnapshot(stableMeta, branchMeta);

  // Check the cache (no context as we may invalidate media cache)
  let entries = await db.query.cacheFileTable.findMany({
    where: and(
      eq(cacheFileTable.owner, owner.toLowerCase()),
      eq(cacheFileTable.repo, repo.toLowerCase()),
      eq(cacheFileTable.branch, branch),
      eq(cacheFileTable.parentPath, dirPath)
    )
  });

  let cacheExpired = false;
  // If set to "-1", the file cache doesn't expire
  if (entries.length > 0 && !FILE_CACHE_EXPIRY_DISABLED) {
    const now = new Date();
    const ttl = parseInt(FILE_CACHE_TTL_MIN, 10) * 60 * 1000; // Defaults to 1 day cache
    cacheExpired = entries[0].updatedAt.getTime() < now.getTime() - ttl;
  }

  let octokit;
  if (stableMeta?.status === "syncing") {
    const githubEntries = await fetchCollectionDirectoryEntries(owner, repo, branch, dirPath, token);
    entries = githubEntries.map((entry: any) => ({
      context: 'collection',
      owner: owner.toLowerCase(),
      repo: repo.toLowerCase(),
      branch,
      parentPath: dirPath,
      name: entry.name,
      path: entry.path,
      type: entry.type === 'blob' ? 'file' : 'dir',
      content: entry.type === "blob" ? entry.object.text : null,
      sha: entry.type === "blob" ? entry.object.oid : null,
      size: entry.type === "blob" ? entry.object.byteSize : null,
      downloadUrl: null,
      updatedAt: new Date(),
      commitSha: null,
      commitTimestamp: null,
    }));
  }

  const shouldRefetch =
    stableMeta?.status === "syncing" ||
    stableMeta?.status === "error" ||
    !hasVerifiedSnapshot ||
    !stableMeta ||
    entries.length === 0 ||
    cacheExpired ||
    (entries.length > 0 && entries[0].context === 'media');

  if (stableMeta?.status !== "syncing" && shouldRefetch) {
    await upsertScopedMeta(owner, repo, branch, scope, {
      status: "syncing",
      error: null,
    });

    try {
      const head = await getBranchHeadInfo(owner, repo, branch, token);
      const githubEntries = await fetchCollectionDirectoryEntries(owner, repo, branch, dirPath, token);
      const mappedEntries = githubEntries.map((entry: any) => ({
        context: 'collection',
        owner: owner.toLowerCase(),
        repo: repo.toLowerCase(),
        branch,
        parentPath: dirPath,
        name: entry.name,
        path: entry.path,
        type: entry.type === 'blob' ? 'file' : 'dir',
        content: entry.type === "blob" ? entry.object.text : null,
        sha: entry.type === "blob" ? entry.object.oid : null,
        size: entry.type === "blob" ? entry.object.byteSize : null,
        downloadUrl: null,
        updatedAt: new Date(),
        commitSha: head.sha,
        commitTimestamp: new Date(head.timestamp),
      }));

      await replaceFolderCache(owner, repo, branch, scope, mappedEntries, head);
      entries = mappedEntries;
    } catch (error: any) {
      await markFolderScopeError(
        owner,
        repo,
        branch,
        "collection",
        dirPath,
        error?.message ? String(error.message) : "Collection cache refresh failed.",
      );
      throw error;
    }
  }

  if (nodeEntryFilename) {
    if (!octokit) octokit = createOctokitInstance(token);

    const subdirs = entries.filter((entry: any) => entry.type === 'dir');

    if (subdirs.length > 0) {
      // Check the cache for node entries
      let nodeEntries = await db.query.cacheFileTable.findMany({
        where: and(
          eq(cacheFileTable.owner, owner.toLowerCase()),
          eq(cacheFileTable.repo, repo.toLowerCase()),
          eq(cacheFileTable.branch, branch),
          inArray(cacheFileTable.path, subdirs.map((dir: any) => `${dir.path}/${nodeEntryFilename}`))
        )
      });
      
      // Query the GitHub API for the missing node entries
      const missingSubdirs = subdirs.filter((dir: any) => !nodeEntries.some((entry: any) => entry.path === `${dir.path}/${nodeEntryFilename}`));
      
      if (missingSubdirs.length > 0) {
        const nodeEntryExpressions = missingSubdirs.map((dir: { path: string }, i: number) => ({
          alias: `nodeFile${i}`,
          expression: `${branch}:${dir.path}/${nodeEntryFilename}`
        }));
        const queryNodeEntries = `
          query ($owner: String!, $repo: String!, ${nodeEntryExpressions.map((nodeEntryExpression: any) => `$exp${nodeEntryExpression.alias}: String!`).join(', ')}) {
            repository(owner: $owner, name: $repo) {
              ${nodeEntryExpressions.map(nodeEntryExpression => `
                ${nodeEntryExpression.alias}: object(expression: $exp${nodeEntryExpression.alias}) {
                  ... on Blob {
                    text
                    oid
                    byteSize
                  }
                }
              `).join('\n')}
            }
          }
        `;
        const variablesNodeEntries = {
          owner, repo,
          ...Object.fromEntries(nodeEntryExpressions.map(nf => [`exp${nf.alias}`, nf.expression]))
        };

        const responseNodeEntries: any = await octokit.graphql(queryNodeEntries, variablesNodeEntries);
        
        for (let i = 0; i < missingSubdirs.length; i++) {
          const dir = missingSubdirs[i];
          const alias = `nodeFile${i}`;
          const nodeEntry = responseNodeEntries.repository?.[alias];
      
          if (nodeEntry) {
            nodeEntries.push({
              id: -1,
              context: '',
              owner: owner.toLowerCase(),
              repo: repo.toLowerCase(),
              branch,
              parentPath: dir.path,
              name: nodeEntryFilename,
              path: `${dir.path}/${nodeEntryFilename}`,
              type: 'file',
              content: nodeEntry.text,
              sha: nodeEntry.oid,
              size: nodeEntry.byteSize,
              downloadUrl: null,
              updatedAt: new Date(),
              commitSha: null,
              commitTimestamp: null
            });
          }
        }
      }
      if (nodeEntries.length > 0) {
        nodeEntries.forEach((entry: any) => {
          entry.isNode = true;
        });
        entries = [...entries, ...nodeEntries];
      }
    }
  }

  return entries;
}

// Attempt to get a media folder from cache, if not found, fetch from GitHub.
const getMediaCache = async (
  owner: string,
  repo: string,
  branch: string,
  path: string,
  token: string,
  nocache?: boolean
) => {
  runInBackground(ensureFileCacheFreshness(owner, repo, branch, token));
  const scope = getFolderScope("media", path);
  const metaState = nocache
    ? { scopeMeta: null, branchMeta: null }
    : await waitForScopeAndBranchMeta(owner, repo, branch, scope);
  const stableMeta = metaState.scopeMeta;
  const branchMeta = metaState.branchMeta;
  const hasVerifiedSnapshot = !!nocache || hasVerifiedFolderSnapshot(stableMeta, branchMeta);

  let entries: any[] = [];

  if (!nocache) {
    // Check for entries from either context
    entries = await db.query.cacheFileTable.findMany({
      where: and(
        eq(cacheFileTable.owner, owner.toLowerCase()),
        eq(cacheFileTable.repo, repo.toLowerCase()),
        eq(cacheFileTable.branch, branch),
        eq(cacheFileTable.parentPath, path)
      )
    });
  }

  let cacheExpired = false;
  // If set to "-1", the file cache doesn't expire
  if (entries.length > 0 && !FILE_CACHE_EXPIRY_DISABLED) {
    const now = new Date();
    const ttl = parseInt(FILE_CACHE_TTL_MIN, 10) * 60 * 1000; // Defaults to 1 day cache
    cacheExpired = entries[0].updatedAt.getTime() < now.getTime() - ttl;
  }

  if (!nocache && stableMeta?.status === "syncing") {
    const githubEntries = await fetchMediaDirectoryEntries(owner, repo, branch, path, token);
    entries = githubEntries.map((entry) => ({
      context: 'media',
      owner: owner.toLowerCase(),
      repo: repo.toLowerCase(),
      branch,
      parentPath: path,
      name: entry.name,
      path: entry.path,
      type: entry.type,
      content: null,
      sha: entry.sha,
      size: entry.size || null,
      downloadUrl: entry.download_url || null,
      updatedAt: new Date(),
      commitSha: null,
      commitTimestamp: null,
    }));
  }

  const shouldRefetch =
    nocache ||
    stableMeta?.status === "syncing" ||
    stableMeta?.status === "error" ||
    (!nocache && !hasVerifiedSnapshot) ||
    !stableMeta ||
    entries.length === 0 ||
    cacheExpired;

  if ((nocache || stableMeta?.status !== "syncing") && shouldRefetch) {
    try {
      const head = await getBranchHeadInfo(owner, repo, branch, token);
      const githubEntries = await fetchMediaDirectoryEntries(owner, repo, branch, path, token);

      const mappedEntries = githubEntries.map(entry => ({
        context: 'media',
        owner: owner.toLowerCase(),
        repo: repo.toLowerCase(),
        branch,
        parentPath: path,
        name: entry.name,
        path: entry.path,
        type: entry.type,
        content: null,
        sha: entry.sha,
        size: entry.size || null,
        downloadUrl: entry.download_url || null,
        updatedAt: new Date(),
        commitSha: head.sha,
        commitTimestamp: new Date(head.timestamp)
      }));

      if (!nocache) {
        await upsertScopedMeta(owner, repo, branch, scope, {
          status: "syncing",
          error: null,
        });
        await replaceFolderCache(owner, repo, branch, scope, mappedEntries, head);
        entries = mappedEntries;
      } else {
        entries = mappedEntries;
      }
    } catch (error: any) {
      if (!nocache) {
        await markFolderScopeError(
          owner,
          repo,
          branch,
          "media",
          path,
          error?.message ? String(error.message) : "Media cache refresh failed.",
        );
      }
      throw error;
    }
  }

  return entries;
};

export { getCollectionCache, getMediaCache };
