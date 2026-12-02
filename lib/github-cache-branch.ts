/**
 * Branch heads and repository snapshots from GitHub, kept in memory for a few
 * seconds, plus the periodic check that the file cache still matches the branch.
 */

import { createOctokitInstance } from "@/lib/utils/octokit";
import { getCacheFileMeta, upsertCacheFileMeta } from "@/lib/github-cache-meta";
import { BRANCH_CACHE_SCOPE, getCacheFileMetaKey } from "@/lib/github-cache-folders";
import { Repo } from "@/types/repo";
import { requestScopedMap } from "@/lib/request-scope";

type BranchHeadInfo = {
  sha: string;
  timestamp: number;
};

type BranchHeadCacheEntry = {
  sha: string;
  timestamp: number;
  expiresAt: number;
};

type RepoSnapshotCacheEntry = {
  value: Repo;
  expiresAt: number;
};

const BRANCH_HEAD_TTL_MS = parseInt(process.env.BRANCH_HEAD_TTL_MS || "15000", 10);
const REPO_META_TTL_MS = parseInt(process.env.REPO_META_TTL_MS || "15000", 10);
const CACHE_RECONCILE_INTERVAL_MIN = process.env.CACHE_CHECK_MIN || "5";
const branchHeadCache = new Map<string, BranchHeadCacheEntry>();
const branchHeadInFlight = requestScopedMap<string, Promise<BranchHeadInfo>>();
const repoSnapshotCache = new Map<string, RepoSnapshotCacheEntry>();
const repoSnapshotInFlight = requestScopedMap<string, Promise<Repo>>();

const getBranchHeadCacheKey = (owner: string, repo: string, branch: string) =>
  `${owner.toLowerCase()}::${repo.toLowerCase()}::${branch}`;

const getRepoSnapshotCacheKey = (owner: string, repo: string) =>
  `${owner.toLowerCase()}::${repo.toLowerCase()}`;

const setBranchHeadInfo = (
  owner: string,
  repo: string,
  branch: string,
  info: BranchHeadInfo,
) => {
  const key = getBranchHeadCacheKey(owner, repo, branch);
  branchHeadCache.set(key, {
    sha: info.sha,
    timestamp: info.timestamp,
    expiresAt: Date.now() + BRANCH_HEAD_TTL_MS,
  });
};

const getBranchHeadInfo = async (
  owner: string,
  repo: string,
  branch: string,
  token: string,
  options?: { force?: boolean },
): Promise<BranchHeadInfo> => {
  const key = getBranchHeadCacheKey(owner, repo, branch);

  if (!options?.force) {
    const cached = branchHeadCache.get(key);
    if (cached && cached.expiresAt > Date.now()) {
      return {
        sha: cached.sha,
        timestamp: cached.timestamp,
      };
    }
  }

  const inFlight = branchHeadInFlight.get(key);
  if (inFlight) return inFlight;

  const job = (async () => {
    const octokit = createOctokitInstance(token);
    const response = await octokit.rest.repos.getBranch({
      owner,
      repo,
      branch,
    });
    const timestampValue =
      response.data.commit.commit?.committer?.date ??
      response.data.commit.commit?.author?.date ??
      null;
    const parsedTimestamp = timestampValue ? Date.parse(timestampValue) : Number.NaN;
    const info = {
      sha: response.data.commit.sha,
      timestamp: Number.isNaN(parsedTimestamp) ? Date.now() : parsedTimestamp,
    };
    setBranchHeadInfo(owner, repo, branch, info);
    return info;
  })();

  branchHeadInFlight.set(key, job);
  try {
    return await job;
  } finally {
    branchHeadInFlight.delete(key);
  }
};

const getBranchHeadSha = async (
  owner: string,
  repo: string,
  branch: string,
  token: string,
  options?: { force?: boolean },
): Promise<string> => {
  const info = await getBranchHeadInfo(owner, repo, branch, token, options);
  return info.sha;
};

const setBranchHeadSha = (
  owner: string,
  repo: string,
  branch: string,
  sha: string,
) => {
  setBranchHeadInfo(owner, repo, branch, {
    sha,
    timestamp: Date.now(),
  });
};

const getRepoSnapshot = async (
  owner: string,
  repo: string,
  token: string,
  options?: { force?: boolean },
): Promise<Repo> => {
  const key = getRepoSnapshotCacheKey(owner, repo);

  if (!options?.force) {
    const cached = repoSnapshotCache.get(key);
    if (cached && cached.expiresAt > Date.now()) return cached.value;
  }

  const inFlight = repoSnapshotInFlight.get(key);
  if (inFlight) return inFlight;

  const job = (async () => {
    const octokit = createOctokitInstance(token);
    const [repoResponse, firstBranchesResponse] = await Promise.all([
      octokit.rest.repos.get({ owner, repo }),
      octokit.rest.repos.listBranches({ owner, repo, page: 1, per_page: 100 }),
    ]);

    const branches = [...firstBranchesResponse.data];
    let page = 2;
    let lastPageCount = firstBranchesResponse.data.length;
    while (lastPageCount === 100) {
      const branchesResponse = await octokit.rest.repos.listBranches({
        owner,
        repo,
        page,
        per_page: 100,
      });
      lastPageCount = branchesResponse.data.length;
      if (lastPageCount === 0) break;
      branches.push(...branchesResponse.data);
      page++;
    }

    const value: Repo = {
      id: repoResponse.data.id,
      owner: repoResponse.data.owner.login,
      ownerId: repoResponse.data.owner.id,
      repo: repoResponse.data.name,
      defaultBranch: repoResponse.data.default_branch,
      branches: branches.map((branchItem) => branchItem.name),
      isPrivate: repoResponse.data.private,
    };

    repoSnapshotCache.set(key, {
      value,
      expiresAt: Date.now() + REPO_META_TTL_MS,
    });
    return value;
  })();

  repoSnapshotInFlight.set(key, job);
  try {
    return await job;
  } finally {
    repoSnapshotInFlight.delete(key);
  }
};

type CacheMetaLike = {
  status?: string | null;
  commitSha?: string | null;
} | null | undefined;

const cacheFileReconcileInFlight = requestScopedMap<string, Promise<void>>();
const cacheFileCheckTTLms = parseInt(CACHE_RECONCILE_INTERVAL_MIN, 10) * 60 * 1000;

const reconcileFileCache = async (
  owner: string,
  repo: string,
  branch: string,
  token: string,
) => {
  const key = getCacheFileMetaKey(owner, repo, branch);
  if (cacheFileReconcileInFlight.has(key)) {
    return cacheFileReconcileInFlight.get(key)!;
  }

  const job = (async () => {
    try {
      const head = await getBranchHeadInfo(owner, repo, branch, token);

      await upsertCacheFileMeta(owner, repo, branch, {
        path: BRANCH_CACHE_SCOPE.path,
        context: BRANCH_CACHE_SCOPE.context,
        commitSha: head.sha,
        commitTimestamp: new Date(head.timestamp),
        status: "ok",
        error: null,
      });
    } catch (error: any) {
      await upsertCacheFileMeta(owner, repo, branch, {
        path: BRANCH_CACHE_SCOPE.path,
        context: BRANCH_CACHE_SCOPE.context,
        status: "error",
        error: error?.message ? String(error.message) : "Cache reconcile failed.",
      });
      throw error;
    } finally {
      cacheFileReconcileInFlight.delete(key);
    }
  })();

  cacheFileReconcileInFlight.set(key, job);
  return job;
};

const ensureFileCacheFreshness = async (
  owner: string,
  repo: string,
  branch: string,
  token: string,
  options?: { force?: boolean }
) => {
  const meta = await getCacheFileMeta(owner, repo, branch, BRANCH_CACHE_SCOPE);
  const due =
    options?.force ||
    !meta?.lastCheckedAt ||
    Date.now() - meta.lastCheckedAt.getTime() > cacheFileCheckTTLms;

  if (!due) return;
  await reconcileFileCache(owner, repo, branch, token);
};

const hasVerifiedFolderSnapshot = (
  scopeMeta: CacheMetaLike,
  branchMeta?: CacheMetaLike,
) =>
  scopeMeta?.status === "ok" &&
  !!scopeMeta.commitSha &&
  (!branchMeta?.commitSha || scopeMeta.commitSha === branchMeta.commitSha);


export {
  getBranchHeadInfo,
  getBranchHeadSha,
  setBranchHeadSha,
  getRepoSnapshot,
  ensureFileCacheFreshness,
  hasVerifiedFolderSnapshot,
};
