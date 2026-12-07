import { type NextRequest } from "next/server";
import { isPathInSchema } from "@/lib/schema-path";
import { restrictConfigForUser } from "@/lib/collaborator-permissions";
import { createOctokitInstance } from "@/lib/utils/octokit";
import { getSchemaByName } from "@/lib/schema";
import { parse, stringify } from "@/lib/serialization";
import { getConfig } from "@/lib/config-store";
import { getFileExtension, normalizePath, serializedTypes } from "@/lib/utils/file";
import { getToken } from "@/lib/token";
import { createHttpError, toErrorResponse } from "@/lib/api-error";
import { requireApiUserSession } from "@/lib/session-server";
import { githubSaveFile } from "@/lib/github-save-file";
import { updateFileCache } from "@/lib/github-cache-file";
import { entryTitle, logActivity, schemaLabel } from "@/lib/activity";
import { resolveCommitIdentity } from "@/lib/commit-message";
import { selectOptions } from "@/lib/mobile-setup";

/**
 * Webstudio phone: change one or two simple fields of a list item in one tap
 * (status, "on the homepage", sold, price), without opening the item.
 *
 * POST /api/[owner]/[repo]/[branch]/entries/[path]/quick
 * body: { name: "occasions", set: { status: "Gereserveerd" } }
 *
 * Only top-level yes/no, choice, number and short text fields. The file is
 * read as it is on GitHub, only these fields change, the rest stays as is.
 */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ owner: string; repo: string; branch: string; path: string }> },
) {
  try {
    const params = await context.params;
    const sessionResult = await requireApiUserSession();
    if ("response" in sessionResult) return sessionResult.response;
    const user = sessionResult.user;

    const { token } = await getToken(user, params.owner, params.repo, true);
    if (!token) throw createHttpError("Token not found", 401);

    const body: any = await request.json().catch(() => ({}));
    const name = typeof body?.name === "string" ? body.name : "";
    const set = body?.set && typeof body.set === "object" ? body.set as Record<string, unknown> : null;
    if (!name || !set || Object.keys(set).length === 0 || Object.keys(set).length > 5) {
      throw createHttpError("\"name\" and \"set\" are required.", 400);
    }

    const config = await restrictConfigForUser(
      await getConfig(params.owner, params.repo, params.branch, { getToken: async () => token }),
      user, params.owner, params.repo,
    );
    if (!config) throw createHttpError("Configuration not found.", 404);
    const schema: any = getSchemaByName(config.object, name);
    if (!schema || schema.type !== "collection") throw createHttpError(`List "${name}" not found.`, 404);
    if (!serializedTypes.includes(schema.format) || !Array.isArray(schema.fields) || schema.list) {
      throw createHttpError("This list can't be changed this way.", 400);
    }

    const normalizedPath = normalizePath(params.path);
    if (!isPathInSchema(normalizedPath, schema)) throw createHttpError("Invalid path.", 400);
    if (getFileExtension(normalizedPath) !== (schema.extension ?? "")) throw createHttpError("Invalid extension.", 400);

    // Check every value against its field.
    const changes: Record<string, unknown> = {};
    for (const [key, raw] of Object.entries(set)) {
      const field = schema.fields.find((item: any) => item?.name === key);
      if (!field || field.hidden || field.readonly || field.list) throw createHttpError(`Field "${key}" can't be changed here.`, 400);
      if (field.type === "boolean") {
        if (typeof raw !== "boolean") throw createHttpError(`"${key}" must be yes or no.`, 400);
        changes[key] = raw;
      } else if (field.type === "select" && !field.options?.multiple) {
        const value = raw === null ? "" : String(raw);
        const allowed = selectOptions(field).map((option) => option.value);
        if (value !== "" && !allowed.includes(value)) throw createHttpError(`"${value}" is not a choice of "${key}".`, 400);
        if (value === "" && field.required) throw createHttpError(`"${key}" is required.`, 400);
        changes[key] = value;
      } else if (field.type === "number") {
        if (raw === null || raw === "") {
          if (field.required) throw createHttpError(`"${key}" is required.`, 400);
          changes[key] = null;
        } else {
          const value = typeof raw === "number" ? raw : Number(String(raw).replace(",", "."));
          if (!Number.isFinite(value)) throw createHttpError(`"${key}" must be a number.`, 400);
          changes[key] = value;
        }
      } else if (field.type === "string") {
        if (typeof raw !== "string" || raw.length > 500) throw createHttpError(`"${key}" must be a short text.`, 400);
        changes[key] = raw;
      } else {
        throw createHttpError(`Field "${key}" can't be changed here.`, 400);
      }
    }

    const octokit = createOctokitInstance(token);
    let current;
    try {
      current = await octokit.rest.repos.getContent({ owner: params.owner, repo: params.repo, path: normalizedPath, ref: params.branch });
    } catch (error: any) {
      if (error?.status === 404) throw createHttpError("Not found", 404);
      throw error;
    }
    if (Array.isArray(current.data) || current.data.type !== "file") throw createHttpError("Expected a file.", 400);

    const text = Buffer.from(current.data.content, "base64").toString();
    const contentObject: Record<string, any> = parse(text, { format: schema.format, delimiters: schema.delimiters }) || {};
    for (const [key, value] of Object.entries(changes)) {
      if (value === null || value === "") delete contentObject[key];
      else contentObject[key] = value;
    }
    const output = stringify(contentObject, { format: schema.format, delimiters: schema.delimiters });
    const contentBase64 = Buffer.from(output).toString("base64");

    const committer = resolveCommitIdentity({ configObject: config.object, identityOverride: schema?.commit?.identity }) === "user" && user.email
      ? { name: user.name?.trim() || user.email, email: user.email }
      : undefined;
    const response = await githubSaveFile(
      token, params.owner, params.repo, params.branch, normalizedPath, contentBase64, current.data.sha,
      {
        configObject: config.object,
        templatesOverride: schema?.commit?.templates,
        contentName: name,
        user: user.email || user.name || String(user.id || ""),
        onConflict: "error",
        committer,
      },
    );

    if (response?.data.content && response?.data.commit) {
      await updateFileCache("collection", params.owner, params.repo, params.branch, {
        type: "modify",
        path: response.data.content.path!,
        sha: response.data.content.sha!,
        content: output,
        size: response.data.content.size,
        downloadUrl: response.data.content.download_url,
        commit: {
          sha: response.data.commit.sha!,
          timestamp: new Date(response.data.commit.committer?.date ?? new Date().toISOString()).getTime(),
        },
      });
      await logActivity({
        owner: params.owner,
        repo: params.repo,
        branch: params.branch,
        user,
        action: "update",
        label: schemaLabel(schema, name),
        title: entryTitle(contentObject, normalizedPath),
        path: normalizedPath,
      });
    }

    return Response.json({
      status: "success",
      data: { sha: response?.data.content?.sha, path: normalizedPath, commit: response?.data.commit?.sha, fields: changes },
    });
  } catch (error: any) {
    console.error(error);
    return toErrorResponse(error);
  }
}
