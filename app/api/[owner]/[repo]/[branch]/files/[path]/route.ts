import { type NextRequest } from "next/server";
import { restrictConfigForUser } from "@/lib/collaborator-permissions";
import { createOctokitInstance } from "@/lib/utils/octokit";
import { isContentOperationAllowed } from "@/lib/operations";
import { writeFns } from "@/fields/registry";
import { configVersion, parseConfig, normalizeConfig } from "@/lib/config";
import { stringify, parse } from "@/lib/serialization";
import { deepMap, generateZodSchema, getSchemaByName, sanitizeObject } from "@/lib/schema";
import { getConfig, updateConfig } from "@/lib/config-store";
import { getFileExtension, getFileName, normalizePath, serializedTypes, getParentPath } from "@/lib/utils/file";
import { assertGithubIdentity } from "@/lib/authz-shared";
import { getToken } from "@/lib/token";
import { updateFileCache } from "@/lib/github-cache-file";
import { createHttpError, toErrorResponse } from "@/lib/api-error";
import mergeWith from "lodash.mergewith";
import { entryTitle, logActivity, schemaLabel } from "@/lib/activity";
import { buildCommitTokens, resolveCommitIdentity, resolveCommitMessage } from "@/lib/commit-message";
import { requireApiUserSession } from "@/lib/session-server";
import { recordMove } from "@/lib/redirects";
import { githubSaveFile } from "@/lib/github-save-file";
import { enforceClientLocks, hasClientLocks } from "@/lib/field-locks";
import { hasGithubIdentity } from "@/lib/authz-shared";
import { isPathInSchema } from "@/lib/schema-path";
import { t } from "@/lib/i18n";

/**
 * Create, update and delete individual files in a GitHub repository.
 * 
 * POST /api/[owner]/[repo]/[branch]/files/[path]
 * DELETE /api/[owner]/[repo]/[branch]/files/[path]
 * 
 * Requires authentication.
 */

export async function POST(
  request: Request,
  context: { params: Promise<{ owner: string, repo: string, branch: string, path: string }> }
) {
  try {
    const params = await context.params;
    const sessionResult = await requireApiUserSession();
    if ("response" in sessionResult) return sessionResult.response;
    const user = sessionResult.user;

    const { token } = await getToken(user, params.owner, params.repo, true);
    if (!token) throw new Error("Token not found");

    const normalizedPath = normalizePath(params.path);

    const config = await restrictConfigForUser(await getConfig(params.owner, params.repo, params.branch, { getToken: async () => token }), user, params.owner, params.repo);
    if (!config && normalizedPath !== ".pages.yml") throw new Error(`Configuration not found for ${params.owner}/${params.repo}/${params.branch}.`);

    const data: any = await request.json();
    // Webstudio: "replace" (only for photos and files) overwrites a file with the
    // same name, after the client chose "Vervangen" in the upload question.
    const onConflict = data.onConflict === "error"
      ? "error"
      : data.onConflict === "replace" && data.type === "media"
        ? "replace"
        : "rename";

    let contentBase64;
    let schema: any;
    let schemaCommitTemplates: Record<string, string> | undefined;
    let schemaCommitIdentity: "app" | "user" | undefined;
    let activityContent: any;

    switch (data.type) {
      case "content":
        if (!data.name) throw new Error(`"name" is required for content.`);

        schema = getSchemaByName(config?.object, data.name);
        if (!schema) throw new Error(`Content schema not found for ${data.name}.`);
        if (!data.sha && !isContentOperationAllowed("create", { schema })) {
          throw createHttpError(`Creating entries isn't allowed for "${data.name}".`, 403);
        }
        schemaCommitTemplates = schema?.commit?.templates;
        schemaCommitIdentity = schema?.commit?.identity;

        if (!isPathInSchema(normalizedPath, schema)) throw new Error(`Invalid path "${params.path}" for ${data.type} "${data.name}".`);

        if (schema.subfolders === false && getParentPath(normalizedPath) !== schema.path) {
          throw new Error(`Subfolders are not allowed for collection "${data.name}".`);
        }

        if (getFileName(normalizedPath) === ".gitkeep") {
          // Folder creation
          contentBase64 = "";
        } else {
          if (getFileExtension(normalizedPath) !== (schema.extension ?? "")) throw new Error(`Invalid extension "${getFileExtension(normalizedPath)}" for ${data.type} "${data.name}".`);

          if (serializedTypes.includes(schema.format) && schema.fields) {
            let contentFields;
            let contentObject;

            // Wrapping things in listWrapper to deal with lists at the root
            if (schema.list) {
              contentObject = { listWrapper: data.content };
              contentFields = [{
                name: "listWrapper",
                type: "object",
                list: true,
                fields: schema.fields
              }]
            } else {
              contentObject = data.content;
              contentFields = schema.fields;
            }
            
            // Use mapBlocks to convert config blocks array to a map
            const zodSchema = generateZodSchema(contentFields);
            const zodValidation = zodSchema.safeParse(contentObject);
            
            if (zodValidation.success === false ) {
              const errorMessages = zodValidation.error.errors.map((error: any) => {
                let message = error.message;
                if (error.path.length > 0) message = `${message} at ${error.path.join(".")}`;
                return message;
              });
              throw new Error(`Content validation failed: ${errorMessages.join(", ")}`);
            }

            const validatedContentObject = deepMap(
              zodValidation.data,
              contentFields,
              (value, field) => {
                const fieldType = field.type as string;
                return writeFns[fieldType] ? writeFns[fieldType](value, field, config || {}) : value;
              }
            );

            const unwrappedContentObject = schema.list
              ? validatedContentObject.listWrapper
              : validatedContentObject;
            activityContent = unwrappedContentObject;

            let finalContentObject = JSON.parse(JSON.stringify(unwrappedContentObject));

            // Webstudio: a client is held to the locked fields of .pages.yml (see lib/field-locks.ts).
            const clientLocks = !hasGithubIdentity(user) && hasClientLocks(contentFields);
            const readExisting = async (filePath: string) => {
              const octokit = createOctokitInstance(token);
              const response = await octokit.rest.repos.getContent({
                owner: params.owner,
                repo: params.repo,
                path: filePath,
                ref: params.branch
              });

              if (Array.isArray(response.data)) {
                throw new Error("Expected a file but found a directory");
              } else if (response.data.type !== "file") {
                throw new Error("Invalid response type");
              }

              const existingContent = Buffer.from(response.data.content, "base64").toString();
              return parse(existingContent, { format: schema.format, delimiters: schema.delimiters });
            };
            let existingForLocks: any = undefined;

            if (config?.object?.settings?.content?.merge && data.sha && !schema.list) {
              const existingContentObject = await readExisting(normalizedPath);
              existingForLocks = existingContentObject;

              finalContentObject = mergeWith({}, existingContentObject, unwrappedContentObject, (objValue: any, srcValue: any) => {
                if (Array.isArray(srcValue)) {
                  return srcValue;
                }
              });
            }
            
            if (clientLocks) {
              // The entry as it is now. A copy ("Dupliceren") starts from the entry it copies.
              let previous: any = null;
              if (data.sha) {
                previous = existingForLocks !== undefined ? existingForLocks : await readExisting(normalizedPath);
              } else if (typeof data.copyFrom === "string" && data.copyFrom) {
                const source = normalizePath(data.copyFrom);
                if (
                  isPathInSchema(source, schema)
                  && getFileExtension(source) === (schema.extension ?? "")
                  && !(schema.subfolders === false && getParentPath(source) !== schema.path)
                ) {
                  previous = await readExisting(source).catch(() => null);
                }
              }
              // Both go through the same file format, so equal values compare equal.
              const options = { format: schema.format, delimiters: schema.delimiters };
              const next = parse(stringify(sanitizeObject(finalContentObject), options), options);
              const wrap = (value: any) => schema.list ? { listWrapper: Array.isArray(value) ? value : [] } : (value ?? {});
              const nextWrapped = wrap(next);
              try {
                enforceClientLocks(nextWrapped, previous ? wrap(previous) : null, contentFields, config?.object || {});
              } catch (error: any) {
                if (error?.status === 400 && error?.label) {
                  throw createHttpError(t("The block \"{block}\" may be used only once.", { block: error.label }), 400);
                }
                throw error;
              }
              finalContentObject = schema.list ? nextWrapped.listWrapper : nextWrapped;
            }

            const stringifiedContentObject = stringify(
              sanitizeObject(finalContentObject),
              {
                format: schema.format,
                delimiters: schema.delimiters
              }
            );
            contentBase64 = Buffer.from(stringifiedContentObject).toString("base64");
          } else {
            contentBase64 = Buffer.from(data.content.body ?? "").toString("base64");
          }
        }
        break;
      case "media":
        if (!data.name) throw new Error(`"name" is required for media.`);

        schema = getSchemaByName(config?.object, data.name, "media");
        if (!schema) throw new Error(`Media schema not found for ${data.name}.`);
        schemaCommitTemplates = schema?.commit?.templates;
        schemaCommitIdentity = schema?.commit?.identity;

        if (!isPathInSchema(normalizedPath, schema, "media")) throw new Error(`Invalid path "${params.path}" for media "${data.name}".`);
        
        if (getFileName(normalizedPath) === ".gitkeep") {
          // Folder creation
          contentBase64 = "";
        } else {
          if (
            schema.extensions?.length > 0 &&
            !schema.extensions.includes(getFileExtension(normalizedPath))
          ) throw new Error(`Invalid extension "${getFileExtension(normalizedPath)}" for media.`);

          contentBase64 = data.content;
        }
        break;
      case "settings":
        assertGithubIdentity(user, "Only GitHub users can manage settings.");
        if (normalizedPath !== ".pages.yml") throw new Error(`Invalid path "${params.path}" for settings.`);
        if (!data.sha && !isContentOperationAllowed("create", { scope: "settings" })) {
          throw createHttpError(`Creating the settings file isn't allowed.`, 403);
        }

        contentBase64 = Buffer.from(data.content.body ?? "").toString("base64");
        break;
      default:
        throw new Error(`Invalid type "${data.type}".`);
    }

    const commitIdentity = resolveCommitIdentity({
      configObject: config?.object,
      identityOverride: schemaCommitIdentity,
    });
    const committer = (
      commitIdentity === "user" &&
      user.email
    )
      ? {
          name: user.name?.trim() || user.email,
          email: user.email,
        }
      : undefined;
    
    const response = await githubSaveFile(
      token,
      params.owner,
      params.repo,
      params.branch,
      normalizedPath,
      contentBase64,
      data.sha,
      {
        configObject: config?.object,
        templatesOverride: schemaCommitTemplates,
        contentName: data.name,
        user: user.email || user.name || String(user.id || ""),
        onConflict,
        committer,
      }
    );
  
    const savedPath = response?.data.content?.path;

    let newConfig;
    if (data.type === "settings") {
      const parsedConfig = parseConfig(data.content.body ?? "");
      const configObject = normalizeConfig(parsedConfig.document.toJSON());
      newConfig = {
        owner: params.owner,
        repo: params.repo,
        branch: params.branch,
        sha: response?.data.content?.sha as string,
        version: configVersion ?? "0.0",
        object: configObject
      };
      
      await updateConfig(newConfig);
    }
    
    if (response?.data.content && response?.data.commit) {
      // If the file is successfully saved, update the cache
      await updateFileCache(
        data.type === 'content' ? 'collection' : 'media',
        params.owner,
        params.repo,
        params.branch,
        {
          type: data.sha || (response as { replaced?: boolean }).replaced ? 'modify' : 'add',
          path: response.data.content.path!,
          sha: response.data.content.sha!,
          content: Buffer.from(contentBase64, 'base64').toString('utf-8'),
          size: response.data.content.size,
          downloadUrl: response.data.content.download_url,
          commit: {
            sha: response.data.commit.sha!,
            timestamp: new Date(response.data.commit.committer?.date ?? new Date().toISOString()).getTime()
          }
        }
      );
    }

    // Webstudio: "Jolande wijzigde Openingstijden" in the Logboek.
    if (response?.data.content && response?.data.commit) {
      await logActivity({
        owner: params.owner,
        repo: params.repo,
        branch: params.branch,
        user,
        action: data.type === "settings" ? "settings" : data.type === "media" ? "upload" : data.sha ? "update" : "create",
        label: data.type === "settings" ? null : schemaLabel(schema, data.name),
        title: data.type === "media"
          ? getFileName(savedPath || normalizedPath)
          : schema?.type === "collection" ? entryTitle(activityContent, savedPath) : null,
        path: savedPath || normalizedPath,
      });
    }

    return Response.json({
      status: "success",
      message: savedPath !== normalizedPath
        ? `File "${normalizedPath}" saved successfully but renamed to "${savedPath}" to avoid naming conflict.`
        : `File "${normalizedPath}" saved successfully.`,
      data: {
        type: response?.data.content?.type,
        sha: response?.data.content?.sha,
        name: response?.data.content?.name,
        path: savedPath,
        extension: getFileExtension(response?.data.content?.name || ""),
        size: response?.data.content?.size,
        url: response?.data.content?.download_url,
        commit: response?.data.commit?.sha,
        config: newConfig ?? undefined,
      }
    });
  } catch (error: any) {
    console.error(error);
    return toErrorResponse(error);
  }
};

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ owner: string, repo: string, branch: string, path: string }> }
) {
  try {
    const params = await context.params;
    const sessionResult = await requireApiUserSession();
    if ("response" in sessionResult) return sessionResult.response;
    const user = sessionResult.user;

    const { token } = await getToken(user, params.owner, params.repo, true);
    if (!token) throw new Error("Token not found");

    if (!isContentOperationAllowed("delete", { scope: "settings" }) && params.path === ".pages.yml") {
      throw createHttpError(`Deleting the settings file isn't allowed.`, 403);
    }

    const searchParams = request.nextUrl.searchParams;
    const sha = searchParams.get("sha");
    const type = searchParams.get("type");
    const name = searchParams.get("name");

    if (!type || !["content", "media"].includes(type)) throw new Error(`"type" is required and must be set to "content" or "media".`);
    if (!name && type === "content") throw new Error(`"name" is required.`);
    if (!sha) throw new Error(`"sha" is required.`);

    const config = await restrictConfigForUser(await getConfig(params.owner, params.repo, params.branch, { getToken: async () => token }), user, params.owner, params.repo);
    if (!config) throw new Error(`Configuration not found for ${params.owner}/${params.repo}/${params.branch}.`);

    const normalizedPath = normalizePath(params.path);
    let schema;
    let schemaCommitTemplates: Record<string, string> | undefined;
    let schemaCommitIdentity: "app" | "user" | undefined;

    switch (type) {
      case "content":
        if (!name) throw new Error(`"name" is required for content.`);

        schema = getSchemaByName(config.object, name);
        if (!schema) throw new Error(`Content schema not found for ${name}.`);
        if (!isContentOperationAllowed("delete", { schema })) {
          throw createHttpError(`Deleting entries isn't allowed for "${name}".`, 403);
        }
        schemaCommitTemplates = schema?.commit?.templates;
        schemaCommitIdentity = schema?.commit?.identity;
        
        if (!isPathInSchema(normalizedPath, schema)) throw new Error(`Invalid path "${params.path}" for ${type} "${name}".`);
        
        if (schema.subfolders === false && getParentPath(normalizedPath) !== schema.path) {
          throw new Error(`Subfolders are not allowed for collection "${name}".`);
        }
        
        if (getFileExtension(normalizedPath) !== (schema.extension ?? "")) throw new Error(`Invalid extension "${getFileExtension(normalizedPath)}" for ${type} "${name}".`);
        break;
      case "media":
        if (!name) throw new Error(`"name" is required for media.`);

        schema = getSchemaByName(config.object, name, "media");
        if (!schema) throw new Error(`Media schema not found for ${name}.`);
        schemaCommitTemplates = schema?.commit?.templates;
        schemaCommitIdentity = schema?.commit?.identity;

        if (!isPathInSchema(normalizedPath, schema, "media")) throw new Error(`Invalid path "${params.path}" for media "${name}".`);

        if (
          schema.extensions?.length > 0 &&
          !schema.extensions.includes(getFileExtension(normalizedPath))
        ) throw new Error(`Invalid extension "${getFileExtension(normalizedPath)}" for media.`);
        break;
    }

    const commitIdentity = resolveCommitIdentity({
      configObject: config.object,
      identityOverride: schemaCommitIdentity,
    });
    const committer = (
      commitIdentity === "user" &&
      user.email
    )
      ? {
          name: user.name?.trim() || user.email,
          email: user.email,
        }
      : undefined;
    
    const octokit = createOctokitInstance(token);
    const response = await octokit.rest.repos.deleteFile({
      owner: params.owner,
      repo: params.repo,
      branch: params.branch,
      path: normalizedPath,
      sha: sha,
      message: resolveCommitMessage({
        configObject: config.object,
        templatesOverride: schemaCommitTemplates,
        action: "delete",
        tokens: buildCommitTokens({
          action: "delete",
          owner: params.owner,
          repo: params.repo,
          branch: params.branch,
          path: normalizedPath,
          contentName: name || undefined,
          user: user.email || user.name || String(user.id || ""),
          userName: committer?.name,
          userEmail: committer?.email,
        }),
      }),
      committer,
    });

    // Update cache after successful deletion
    await updateFileCache(
      type === "content" ? "collection" : "media",
      params.owner,
      params.repo,
      params.branch,
      {
        type: 'delete',
        path: normalizedPath,
        commit: response?.data.commit?.sha
          ? {
              sha: response.data.commit.sha,
              timestamp: new Date(
                response.data.commit.committer?.date ?? new Date().toISOString(),
              ).getTime(),
            }
          : undefined,
      }
    );

    // Webstudio: a deleted page's web address sends visitors on instead of "not found".
    if (type === "content" && schema?.type === "collection") {
      await recordMove({
        token,
        owner: params.owner,
        repo: params.repo,
        branch: params.branch,
        configObject: config.object,
        from: normalizedPath,
        to: null,
        committer,
      });
    }

    await logActivity({
      owner: params.owner,
      repo: params.repo,
      branch: params.branch,
      user,
      action: "delete",
      label: schemaLabel(schema, name),
      title: type === "media" ? getFileName(normalizedPath) : entryTitle(null, normalizedPath),
      path: normalizedPath,
    });

    return Response.json({
      status: "success",
      message: `File "${normalizedPath}" deleted successfully.`,
      data: {
        sha: response?.data.commit.sha,
        name: response?.data.content?.name,
        path: response?.data.content?.path,
      }
    });
  } catch (error: any) {
    console.error(error);
    return toErrorResponse(error);
  }
};
