import "server-only";

/**
 * Webstudio: "Nieuwe klant". Sets up everything a new client site needs in one
 * go, so Jorrit no longer does it by hand (BOUWINSTRUCTIES section 8):
 *
 *   1. GitHub repo in the agency organisation (new from the startpakket, or one
 *      Claude already built).
 *   2. Cloudflare Pages project that builds it, with preview builds for every
 *      branch (needed for the live preview on the concept branch).
 *   3. The startpakket files, or only the addresses filled in (package.json
 *      "repository", the preview address in .pages.yml, website address).
 *   4. The concept branch the client's changes go to.
 *   5. Website address in the CMS and on the GitHub repo; own domain if given.
 *
 * Every step checks first what is already there, so running it again just
 * continues where it stopped (for example after a one-time setting was fixed).
 *
 * Costs: a few dozen GitHub/Cloudflare API calls per click, no Cron, no storage.
 */

import { App } from "@octokit/app";
import { CONCEPT_BRANCH } from "@/lib/concept";
import { requireGithubAppConfig } from "@/lib/github-app-config";
import { getSiteSettings, normalizeSiteUrl, updateSiteSettings } from "@/lib/site-settings";
import { createOctokitInstance } from "@/lib/utils/octokit";
import { getBaseUrl } from "@/lib/base-url";

export type StepState = "klaar" | "nodig" | "fout";

export type NewClientStep = {
  id: "repo" | "cloudflare" | "bestanden" | "concept" | "adres" | "domein" | "uitnodigen";
  title: string;
  state: StepState;
  text: string;
  link?: { href: string; label: string };
};

export type NewClientInput = {
  name: string;
  repo: string;
  start: "startpakket" | "bestaand";
  domain?: string | null;
};

export type NewClientResult = {
  owner: string;
  repo: string;
  steps: NewClientStep[];
  siteUrl: string | null;
  previewUrl: string | null;
  /** The repo's main branch, once known. */
  branch: string | null;
  done: boolean;
};

type Octokit = ReturnType<typeof createOctokitInstance>;

/** Repo and Cloudflare project share this name: lower case, digits and dashes (Cloudflare's rule). */
export const REPO_NAME = /^[a-z0-9](?:[a-z0-9-]{0,56}[a-z0-9])?$/;

/** "Bakkerij De Gouden Krakeling!" -> "bakkerij-de-gouden-krakeling" */
export const suggestRepoName = (name: string) => name
  .normalize("NFKD").replace(/[̀-ͯ]/g, "")
  .toLowerCase()
  .replace(/&/g, " en ")
  .replace(/[^a-z0-9]+/g, "-")
  .replace(/^-+|-+$/g, "")
  .slice(0, 58)
  .replace(/-+$/g, "");

/** "https://www.bakkerij.nl/x" -> "www.bakkerij.nl"; null if it is not a domain. */
export const normalizeDomain = (value: unknown) => {
  const url = normalizeSiteUrl(value);
  if (!url) return null;
  const host = new URL(url).hostname.toLowerCase();
  if (/\.(pages\.dev|workers\.dev)$/.test(host)) return null;
  return host;
};

export const getAgencyOrg = () => process.env.NEW_CLIENT_ORG?.trim() || "New-Abstract";

const isConfigured = () => Boolean(process.env.CLOUDFLARE_API_TOKEN?.trim() && process.env.CLOUDFLARE_ACCOUNT_ID?.trim());

const githubInstallationsUrl = (org: string) => `https://github.com/organizations/${org}/settings/installations`;

// ---------------------------------------------------------------- GitHub

/** A fresh installation token for the organisation (not cached: a new repo must be in it). */
const getOrgOctokit = async (org: string) => {
  const config = await requireGithubAppConfig();
  const app = new App({ appId: config.appId, privateKey: config.privateKey });
  const { data: installation } = await app.octokit.request("GET /orgs/{org}/installation", { org });
  const { data: token } = await app.octokit.request(
    "POST /app/installations/{installation_id}/access_tokens",
    { installation_id: installation.id },
  );
  return {
    octokit: createOctokitInstance(token.token),
    installationId: installation.id,
    selected: installation.repository_selection === "selected",
  };
};

const getRepo = async (octokit: Octokit, owner: string, repo: string) => {
  try {
    return (await octokit.rest.repos.get({ owner, repo })).data;
  } catch (error: any) {
    if (error?.status === 404) return null;
    throw error;
  }
};

const getBranchSha = async (octokit: Octokit, owner: string, repo: string, branch: string) => {
  try {
    const { data } = await octokit.rest.git.getRef({ owner, repo, ref: `heads/${branch}` });
    return data.object.sha;
  } catch (error: any) {
    // 409: the repo has no commits at all yet.
    if (error?.status === 404 || error?.status === 409) return null;
    throw error;
  }
};

const readFile = async (octokit: Octokit, owner: string, repo: string, path: string, ref: string) => {
  try {
    const { data } = await octokit.rest.repos.getContent({ owner, repo, path, ref });
    if (Array.isArray(data) || data.type !== "file" || typeof (data as any).content !== "string") return null;
    return Buffer.from((data as any).content, "base64").toString("utf8");
  } catch (error: any) {
    if (error?.status === 404) return null;
    throw error;
  }
};

type RepoFile = { path: string; content: string };

/** One commit with all files. replaceAll: the commit holds only these files. */
const commitFiles = async (
  octokit: Octokit,
  owner: string,
  repo: string,
  branch: string,
  files: RepoFile[],
  message: string,
  replaceAll = false,
) => {
  const parentSha = await getBranchSha(octokit, owner, repo, branch);
  if (!parentSha) throw new Error(`Branch "${branch}" bestaat niet.`);
  const { data: parent } = await octokit.rest.git.getCommit({ owner, repo, commit_sha: parentSha });
  const { data: tree } = await octokit.rest.git.createTree({
    owner,
    repo,
    ...(replaceAll ? {} : { base_tree: parent.tree.sha }),
    tree: files.map((file) => ({ path: file.path, mode: "100644" as const, type: "blob" as const, content: file.content })),
  });
  const { data: commit } = await octokit.rest.git.createCommit({ owner, repo, message, tree: tree.sha, parents: [parentSha] });
  await octokit.rest.git.updateRef({ owner, repo, ref: `heads/${branch}`, sha: commit.sha });
  return commit.sha;
};

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// ---------------------------------------------------------------- Startpakket

/** The worker's own static files (public/), without a round trip over the internet. */
const readKitFile = async (path: string) => {
  const context = (globalThis as any)[Symbol.for("__cloudflare-context__")];
  const assets = context?.env?.ASSETS;
  const url = new URL(`/kit/${path}`, getBaseUrl());
  const response = assets?.fetch ? await assets.fetch(url.toString()) : await fetch(url, { cache: "no-store" });
  if (!response.ok) throw new Error(`Startpakket: ${path} ontbreekt (${response.status}).`);
  return response.text();
};

const loadStartpakket = async (): Promise<RepoFile[]> => {
  const manifest = JSON.parse(await readKitFile("startpakket/bestanden.json")) as { bestanden: Record<string, string> };
  const entries = Object.entries(manifest.bestanden);
  const contents = await Promise.all(entries.map(([, source]) => readKitFile(source)));
  return entries.map(([path], index) => ({ path, content: contents[index] }));
};

const PREVIEW_PLACEHOLDER = /https:\/\/[A-Za-z0-9.-]*VOORBEELD-ADRES[A-Za-z0-9.-]*\.pages\.dev\/preview/g;
const WEBSITE_PLACEHOLDER = "https://www.bakkerijvoorbeeld.nl";

type FillIn = { owner: string; repo: string; name: string; subdomain: string | null; siteUrl: string | null; fresh: boolean };

/** Puts this client's names and addresses into a file. Returns the file unchanged when nothing applies. */
export const fillIn = (path: string, content: string, values: FillIn) => {
  if (path === "package.json") {
    let next = content.replace(/NAAM-VAN-DE-REPO/g, values.repo);
    if (values.fresh) next = next.replace(/"name":\s*"klantsite"/, `"name": "${values.repo}"`);
    return next;
  }
  if (path === ".pages.yml" && values.subdomain) {
    return content.replace(PREVIEW_PLACEHOLDER, `https://${CONCEPT_BRANCH}.${values.subdomain}/preview`);
  }
  if (path === "content/algemeen.json") {
    try {
      const data = JSON.parse(content);
      let changed = false;
      if (values.fresh && values.name && data.naam === "Bakkerij Voorbeeld") { data.naam = values.name; changed = true; }
      if (values.siteUrl && (data.website === WEBSITE_PLACEHOLDER || (values.fresh && !data.website))) { data.website = values.siteUrl; changed = true; }
      return changed ? `${JSON.stringify(data, null, 2)}\n` : content;
    } catch {
      return content;
    }
  }
  return content;
};

const FILLED_FILES = ["package.json", ".pages.yml", "content/algemeen.json"];

// ---------------------------------------------------------------- Cloudflare

type CfResponse = { ok: boolean; status: number; result: any; message: string };

const cf = async (path: string, init?: { method?: string; body?: unknown; form?: FormData }): Promise<CfResponse> => {
  const account = process.env.CLOUDFLARE_ACCOUNT_ID!.trim();
  const headers: Record<string, string> = { authorization: `Bearer ${process.env.CLOUDFLARE_API_TOKEN!.trim()}` };
  if (init?.body !== undefined) headers["content-type"] = "application/json";
  const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}${path}`, {
    method: init?.method ?? "GET",
    headers,
    body: init?.form ?? (init?.body !== undefined ? JSON.stringify(init.body) : undefined),
    cache: "no-store",
  });
  const payload: any = await response.json().catch(() => null);
  const message = (payload?.errors ?? []).map((error: any) => error?.message).filter(Boolean).join(" ") || `${response.status} ${response.statusText}`;
  return { ok: response.ok && payload?.success !== false, status: response.status, result: payload?.result ?? null, message };
};

// ---------------------------------------------------------------- The steps

/** Done when every step is, except an own domain that only waits for DNS at the registrar. */
export const isDone = (steps: NewClientStep[]) =>
  steps.every((step) => step.state === "klaar" || (step.id === "domein" && step.state === "nodig"));

/** Files GitHub can put in a new repo; a repo with only these may get the startpakket. */
const NEW_REPO_FILES = new Set(["README.md", ".gitignore", "LICENSE"]);

export const setUpNewClient = async (input: NewClientInput): Promise<NewClientResult> => {
  const owner = getAgencyOrg();
  const repo = input.repo;
  const steps: NewClientStep[] = [];
  const result: NewClientResult = { owner, repo, steps, siteUrl: null, previewUrl: null, branch: null, done: false };
  const add = (step: NewClientStep) => { steps.push(step); return step; };
  const finish = () => {
    result.done = isDone(steps);
    return result;
  };

  // 1. GitHub repo ---------------------------------------------------------
  let github: Awaited<ReturnType<typeof getOrgOctokit>>;
  try {
    github = await getOrgOctokit(owner);
  } catch (error: any) {
    add({
      id: "repo", title: "GitHub-repo", state: "nodig",
      text: `Het beheerscherm is niet gekoppeld aan de organisatie ${owner} (${error?.message || error}). Installeer de koppeling daar.`,
      link: { href: githubInstallationsUrl(owner), label: "Koppelingen in GitHub" },
    });
    return finish();
  }
  let octokit = github.octokit;
  let repoData = await getRepo(octokit, owner, repo);
  let createdRepo = false;

  if (!repoData && input.start === "bestaand") {
    add({
      id: "repo", title: "GitHub-repo", state: "nodig",
      text: github.selected
        ? `Het beheerscherm ziet ${owner}/${repo} niet. Klopt de naam? Voeg hem dan toe bij de koppeling van het beheerscherm (Configure, onder "Only select repositories") en klik op Verder.`
        : `${owner}/${repo} bestaat niet. Kies "Nieuw startpakket" of controleer de naam.`,
      link: github.selected ? { href: `${githubInstallationsUrl(owner)}/${github.installationId}`, label: "Koppeling openen" } : undefined,
    });
    return finish();
  }

  if (!repoData) {
    try {
      await octokit.rest.repos.createInOrg({
        org: owner,
        name: repo,
        private: true,
        auto_init: true,
        description: `Website van ${input.name}`.slice(0, 300),
      });
      createdRepo = true;
    } catch (error: any) {
      add({
        id: "repo", title: "GitHub-repo", state: "fout",
        text: `De repo kon niet worden gemaakt: ${error?.response?.data?.message || error?.message || error}. Heeft de koppeling van het beheerscherm de rechten "Administration: Read and write"?`,
        link: { href: `${githubInstallationsUrl(owner)}/${github.installationId}`, label: "Koppeling openen" },
      });
      return finish();
    }
    // A new token, so the new repo is in it; and give GitHub a moment for the first commit.
    for (let attempt = 0; attempt < 5 && !repoData; attempt++) {
      if (attempt > 0) await wait(1000);
      github = await getOrgOctokit(owner);
      octokit = github.octokit;
      repoData = await getRepo(octokit, owner, repo);
    }
    if (!repoData) {
      add({
        id: "repo", title: "GitHub-repo", state: "nodig",
        text: `${owner}/${repo} is gemaakt, maar de koppeling van het beheerscherm heeft er nog geen toegang toe. Voeg hem toe (Configure, onder "Only select repositories") en klik op Verder.`,
        link: { href: `${githubInstallationsUrl(owner)}/${github.installationId}`, label: "Koppeling openen" },
      });
      return finish();
    }
  }
  const mainBranch = repoData.default_branch || "main";
  result.branch = mainBranch;
  for (let attempt = 0; attempt < 5 && !(await getBranchSha(octokit, owner, repo, mainBranch)); attempt++) await wait(1000);

  // Never put the startpakket over a repo that already has other work in it,
  // and never touch a repo that is not a client site (no .pages.yml).
  const hasConfig = Boolean(await readFile(octokit, owner, repo, ".pages.yml", mainBranch));
  if (!hasConfig && !createdRepo) {
    let onlyNewRepoFiles = false;
    const mainSha = await getBranchSha(octokit, owner, repo, mainBranch);
    if (mainSha) {
      const { data: commit } = await octokit.rest.git.getCommit({ owner, repo, commit_sha: mainSha });
      const { data: tree } = await octokit.rest.git.getTree({ owner, repo, tree_sha: commit.tree.sha });
      onlyNewRepoFiles = tree.tree.every((entry) => NEW_REPO_FILES.has(entry.path ?? ""));
    }
    if (input.start === "bestaand" || !onlyNewRepoFiles) {
      add({
        id: "repo", title: "GitHub-repo", state: "nodig",
        text: input.start === "bestaand"
          ? `${owner}/${repo} heeft nog geen .pages.yml, dus het is (nog) geen klantsite. Laat Claude de site eerst bouwen volgens BOUWINSTRUCTIES.md, of kies "Nieuw startpakket" met een nieuwe korte naam.`
          : `${owner}/${repo} bestaat al en er staat iets anders in. Kies een andere korte naam.`,
        link: { href: repoData.html_url, label: "Repo bekijken" },
      });
      return finish();
    }
  }

  add({
    id: "repo", title: "GitHub-repo", state: "klaar",
    text: createdRepo ? `${owner}/${repo} is gemaakt (privé).` : `${owner}/${repo} bestaat al en het beheerscherm kan erbij.`,
    link: { href: repoData.html_url, label: "Repo bekijken" },
  });

  // 2. Cloudflare Pages ----------------------------------------------------
  let subdomain: string | null = null;
  let createdProject = false;
  const project = repo;
  if (!isConfigured()) {
    add({
      id: "cloudflare", title: "Cloudflare Pages", state: "nodig",
      text: "Eenmalig instellen: zet CLOUDFLARE_API_TOKEN en CLOUDFLARE_ACCOUNT_ID bij de Worker van het beheerscherm (zie docs/nieuwe-klant.md). Tot die tijd: maak het Pages-project met de hand en klik daarna op Verder.",
      link: { href: "https://dash.cloudflare.com/profile/api-tokens", label: "API-tokens in Cloudflare" },
    });
  } else {
    try {
      let existing = await cf(`/pages/projects/${project}`);
      if (!existing.ok && existing.status !== 404) throw new Error(existing.message);
      if (!existing.ok) {
        const created = await cf("/pages/projects", {
          method: "POST",
          body: {
            name: project,
            production_branch: mainBranch,
            build_config: { build_command: "npm run build", destination_dir: "dist", root_dir: "" },
            source: {
              type: "github",
              config: {
                owner,
                repo_name: repo,
                production_branch: mainBranch,
                production_deployments_enabled: true,
                pr_comments_enabled: false,
                preview_deployment_setting: "all",
              },
            },
          },
        });
        if (!created.ok) {
          add({
            id: "cloudflare", title: "Cloudflare Pages", state: "nodig",
            text: `Cloudflare kon het project niet maken: ${created.message}. Meestal heeft de GitHub-koppeling van Cloudflare ("Cloudflare Workers and Pages") nog geen toegang tot deze repo. Zet die op "All repositories" of voeg de repo toe, en klik op Verder.`,
            link: { href: githubInstallationsUrl(owner), label: "Koppelingen in GitHub" },
          });
        } else {
          existing = created;
          createdProject = true;
        }
      } else {
        const source = existing.result?.source?.config;
        if (source?.repo_name && source.repo_name.toLowerCase() !== repo.toLowerCase()) {
          throw new Error(`Er bestaat al een Cloudflare-project "${project}" voor een andere repo (${source.owner}/${source.repo_name}). Kies een andere naam.`);
        }
        // Made by hand: make sure the concept branch gets built too.
        if (source && source.preview_deployment_setting !== "all") {
          const patched = await cf(`/pages/projects/${project}`, {
            method: "PATCH",
            body: { source: { type: "github", config: { ...source, preview_deployment_setting: "all" } } },
          });
          if (!patched.ok) throw new Error(`Voorbeeldbuilds aanzetten lukte niet: ${patched.message}`);
        }
      }
      if (existing.ok) {
        subdomain = existing.result?.subdomain || null;
        add({
          id: "cloudflare", title: "Cloudflare Pages", state: "klaar",
          text: `${createdProject ? "Project gemaakt" : "Project bestond al"}: bouwt ${mainBranch} als de echte site en elke andere branch (ook ${CONCEPT_BRANCH}) als voorbeeld.`,
          link: subdomain ? { href: `https://${subdomain}`, label: subdomain } : undefined,
        });
      }
    } catch (error: any) {
      add({ id: "cloudflare", title: "Cloudflare Pages", state: "fout", text: String(error?.message || error) });
    }
  }

  // 3. Files ---------------------------------------------------------------
  const settings = await getSiteSettings(owner, repo);
  const domain = input.domain ? normalizeDomain(input.domain) : null;
  const siteUrl = domain ? `https://${domain}` : normalizeSiteUrl(settings.siteUrl) || (subdomain ? `https://${subdomain}` : null);
  result.siteUrl = siteUrl;
  result.previewUrl = subdomain ? `https://${CONCEPT_BRANCH}.${subdomain}/preview` : null;

  let committedMain = false;
  let changedFiles: RepoFile[] = [];
  try {
    if (!hasConfig) {
      const values = { owner, repo, name: input.name, subdomain, siteUrl, fresh: true };
      const files = (await loadStartpakket()).map((file) => ({ path: file.path, content: fillIn(file.path, file.content, values) }));
      await commitFiles(octokit, owner, repo, mainBranch, files, "Startpakket van Webstudio New Abstract", true);
      committedMain = true;
      changedFiles = files.filter((file) => FILLED_FILES.includes(file.path));
      add({
        id: "bestanden", title: "Bestanden", state: subdomain ? "klaar" : "nodig",
        text: subdomain
          ? `Startpakket gezet (${files.length} bestanden), met de naam van de repo en het voorbeeldadres ingevuld.`
          : `Startpakket gezet (${files.length} bestanden). Het voorbeeldadres vul ik in zodra Cloudflare klaar is: klik dan op Verder.`,
      });
    } else {
      const values = { owner, repo, name: input.name, subdomain, siteUrl, fresh: false };
      for (const path of FILLED_FILES) {
        const content = await readFile(octokit, owner, repo, path, mainBranch);
        if (content === null) continue;
        const next = fillIn(path, content, values);
        if (next !== content) changedFiles.push({ path, content: next });
      }
      if (changedFiles.length > 0) {
        await commitFiles(octokit, owner, repo, mainBranch, changedFiles, "Adressen ingevuld door Nieuwe klant");
        committedMain = true;
      }
      const config = await readFile(octokit, owner, repo, ".pages.yml", mainBranch) ?? "";
      const missingPreview = /VOORBEELD-ADRES/.test(config);
      add({
        id: "bestanden", title: "Bestanden", state: missingPreview ? "nodig" : "klaar",
        text: missingPreview
          ? "In .pages.yml staat nog VOORBEELD-ADRES. Dat vul ik in zodra Cloudflare klaar is: klik dan op Verder."
          : changedFiles.length > 0
            ? `Ingevuld: ${changedFiles.map((file) => file.path).join(", ")}.`
            : "Alles stond al goed.",
      });
    }
  } catch (error: any) {
    add({ id: "bestanden", title: "Bestanden", state: "fout", text: String(error?.response?.data?.message || error?.message || error) });
  }

  // 4. Concept branch ------------------------------------------------------
  let committedConcept = false;
  try {
    const conceptSha = await getBranchSha(octokit, owner, repo, CONCEPT_BRANCH);
    const mainSha = await getBranchSha(octokit, owner, repo, mainBranch);
    if (!mainSha) throw new Error(`Branch ${mainBranch} heeft nog geen commit.`);
    if (!conceptSha) {
      await octokit.rest.git.createRef({ owner, repo, ref: `refs/heads/${CONCEPT_BRANCH}`, sha: mainSha });
      committedConcept = true;
      add({ id: "concept", title: "Concept-branch", state: "klaar", text: `Branch ${CONCEPT_BRANCH} gemaakt: daar komen de wijzigingen van de klant tot iemand op "Zet online" klikt.` });
    } else {
      // Same addresses on concept, without touching the client's own changes there.
      const updates: RepoFile[] = [];
      for (const file of changedFiles) {
        const current = await readFile(octokit, owner, repo, file.path, CONCEPT_BRANCH);
        if (current === null) { updates.push(file); continue; }
        const next = fillIn(file.path, current, { owner, repo, name: input.name, subdomain, siteUrl, fresh: false });
        if (next !== current) updates.push({ path: file.path, content: next });
      }
      if (updates.length > 0) {
        await commitFiles(octokit, owner, repo, CONCEPT_BRANCH, updates, "Adressen ingevuld door Nieuwe klant");
        committedConcept = true;
      }
      add({ id: "concept", title: "Concept-branch", state: "klaar", text: `Branch ${CONCEPT_BRANCH} bestond al${updates.length ? "; adressen daar ook ingevuld" : ""}.` });
    }
  } catch (error: any) {
    add({ id: "concept", title: "Concept-branch", state: "fout", text: String(error?.response?.data?.message || error?.message || error) });
  }

  // A project made now only builds on the next push. No push this time: start the builds.
  if (createdProject) {
    for (const [branch, pushed] of [[mainBranch, committedMain], [CONCEPT_BRANCH, committedConcept]] as const) {
      if (pushed) continue;
      const form = new FormData();
      form.set("branch", branch);
      await cf(`/pages/projects/${project}/deployments`, { method: "POST", form }).catch(() => null);
    }
  }

  // 5. Website address -----------------------------------------------------
  try {
    if (siteUrl) {
      await updateSiteSettings(owner, repo, {
        siteUrl,
        nieuweKlant: {
          naam: input.name,
          aangemaakt: (settings.nieuweKlant as any)?.aangemaakt || new Date().toISOString(),
          cloudflareProject: subdomain ? project : (settings.nieuweKlant as any)?.cloudflareProject,
          subdomain: subdomain || (settings.nieuweKlant as any)?.subdomain,
        },
      });
      if (repoData.homepage !== siteUrl) {
        await octokit.rest.repos.update({ owner, repo, homepage: siteUrl }).catch(() => null);
      }
      add({ id: "adres", title: "Webadres", state: "klaar", text: `Het beheerscherm en het overzicht Klanten gebruiken ${siteUrl}.` });
    } else {
      await updateSiteSettings(owner, repo, {
        nieuweKlant: { naam: input.name, aangemaakt: (settings.nieuweKlant as any)?.aangemaakt || new Date().toISOString() },
      });
      add({ id: "adres", title: "Webadres", state: "nodig", text: "Nog geen adres: dat komt van Cloudflare. Klik op Verder als Cloudflare klaar is." });
    }
  } catch (error: any) {
    add({ id: "adres", title: "Webadres", state: "fout", text: String(error?.message || error) });
  }

  // 6. Own domain (optional) -----------------------------------------------
  if (domain) {
    if (!isConfigured() || !subdomain) {
      add({ id: "domein", title: `Eigen domein ${domain}`, state: "nodig", text: "Kan pas als het Cloudflare-project er is." });
    } else {
      try {
        let found = await cf(`/pages/projects/${project}/domains/${domain}`);
        if (!found.ok) {
          found = await cf(`/pages/projects/${project}/domains`, { method: "POST", body: { name: domain } });
          if (!found.ok) throw new Error(found.message);
        }
        const active = found.result?.status === "active";
        const apex = domain.split(".").length === 2;
        add({
          id: "domein", title: `Eigen domein ${domain}`, state: active ? "klaar" : "nodig",
          text: active
            ? "Werkt."
            : apex
              ? `Toegevoegd aan Cloudflare. Nu nog bij de domeinbeheerder: zet de nameservers van ${domain} naar Cloudflare (Add a domain in het Cloudflare-dashboard), dan wordt het vanzelf actief.`
              : `Toegevoegd aan Cloudflare. Nu nog bij de domeinbeheerder een CNAME-record: ${domain.split(".")[0]} → ${subdomain}. Daarna wordt het binnen een uur actief.`,
          link: { href: "https://dash.cloudflare.com/?to=/:account/pages/view/" + project + "/domains", label: "Domeinen in Cloudflare" },
        });
      } catch (error: any) {
        add({ id: "domein", title: `Eigen domein ${domain}`, state: "fout", text: String(error?.message || error) });
      }
    }
  }

  return finish();
};
