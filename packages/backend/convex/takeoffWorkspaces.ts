import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { internalMutation, internalQuery } from "./_generated/server";
import {
  takeoffAppAction,
  takeoffAppMutation,
  takeoffAppQuery,
  requireUser,
  requirePermission,
} from "./lib/rbac";
import {
  attachTakeoffWorkspacePdfResultValidator,
  commitTakeoffWorkspacePdf,
  loadPdfBytes,
  prepareLinkedProjectJson,
} from "./model/procurement/takeoffWorkspacePdf";
import {
  createTakeoffWorkspace,
  deleteTakeoffWorkspace,
  getTakeoffWorkspace,
  getTakeoffWorkspaceFileUrl,
  listTakeoffWorkspaces,
  registerTakeoffWorkspacePdf,
  saveTakeoffWorkspace,
  setTakeoffWorkspaceArchived,
  takeoffWorkspaceCreateInputValidator,
  takeoffWorkspaceDetailValidator,
  takeoffWorkspaceMetadataInputValidator,
  takeoffWorkspaceSummaryValidator,
  takeoffWorkspaceUpdateInputValidator,
  updateTakeoffWorkspace,
} from "./model/procurement/takeoffWorkspaces";

/**
 * Workspaces na nuvem do RLP Takeoff (versão web): armazena o arquivo do
 * levantamento e as plantas PDF no Convex Storage, com controle de acesso
 * `takeoff.use` e revisão otimista para evitar sobrescrita silenciosa.
 */

export const list = takeoffAppQuery({
  args: {
    includeArchived: v.optional(v.boolean()),
  },
  returns: v.array(takeoffWorkspaceSummaryValidator),
  handler: async (ctx, { includeArchived }) =>
    await listTakeoffWorkspaces(ctx, includeArchived ?? false),
});

export const get = takeoffAppQuery({
  args: {
    id: v.id("takeoffWorkspaces"),
  },
  returns: takeoffWorkspaceDetailValidator,
  handler: async (ctx, { id }) => await getTakeoffWorkspace(ctx, id),
});

export const create = takeoffAppMutation({
  args: {
    ...takeoffWorkspaceCreateInputValidator.fields,
    projectStorageId: v.optional(v.id("_storage")),
  },
  returns: v.object({
    id: v.id("takeoffWorkspaces"),
    revision: v.number(),
  }),
  handler: async (ctx, args) =>
    await createTakeoffWorkspace(ctx, ctx.user, args),
});

export const update = takeoffAppMutation({
  args: {
    id: v.id("takeoffWorkspaces"),
    ...takeoffWorkspaceUpdateInputValidator.fields,
  },
  returns: v.object({
    id: v.id("takeoffWorkspaces"),
    revision: v.number(),
    updatedAt: v.number(),
  }),
  handler: async (ctx, args) => await updateTakeoffWorkspace(ctx, ctx.user, args),
});

export const generateUploadUrl = takeoffAppMutation({
  args: {},
  returns: v.string(),
  handler: async (ctx) => await ctx.storage.generateUploadUrl(),
});

export const registerPdf = takeoffAppMutation({
  args: {
    workspaceId: v.id("takeoffWorkspaces"),
    storageId: v.id("_storage"),
    fileName: v.string(),
    contentType: v.optional(v.string()),
  },
  returns: v.object({
    id: v.id("takeoffWorkspaceFiles"),
    storageId: v.id("_storage"),
    fileName: v.string(),
    sizeBytes: v.number(),
    url: v.union(v.string(), v.null()),
  }),
  handler: async (ctx, args) =>
    await registerTakeoffWorkspacePdf(ctx, ctx.user, args),
});

/**
 * Anexa uma planta PDF a um workspace sem expor URL de upload nem storageId:
 * o agente manda o arquivo em base64 (até 3,5 MiB) ou uma URL https (até
 * 100 MiB, p.ex. o `downloadUrl` de `read_sharepoint_file`).
 */
export const getDoc = internalQuery({
  args: { id: v.id("takeoffWorkspaces") },
  returns: v.union(
    v.null(),
    v.object({
      revision: v.number(),
      externalId: v.string(),
      name: v.string(),
      client: v.string(),
      site: v.string(),
      proposalNumber: v.string(),
      estimator: v.string(),
      system: v.string(),
      projectStorageId: v.optional(v.id("_storage")),
    })
  ),
  handler: async (ctx, { id }) => {
    const doc = await ctx.db.get("takeoffWorkspaces", id);
    if (!doc) return null;
    return {
      revision: doc.revision,
      externalId: doc.externalId,
      name: doc.name,
      client: doc.client,
      site: doc.site,
      proposalNumber: doc.proposalNumber,
      estimator: doc.estimator,
      system: doc.system,
      projectStorageId: doc.projectStorageId,
    };
  },
});

export const attachPdf = takeoffAppAction({
  args: {
    workspaceId: v.id("takeoffWorkspaces"),
    fileName: v.string(),
    contentBase64: v.optional(v.string()),
    sourceUrl: v.optional(v.string()),
    contentType: v.optional(v.string()),
  },
  returns: attachTakeoffWorkspacePdfResultValidator,
  handler: async (ctx, args) => {
    const bytes = await loadPdfBytes({
      contentBase64: args.contentBase64,
      sourceUrl: args.sourceUrl,
    });
    const stored: Id<"_storage">[] = [];
    try {
      const pdfStorageId = await ctx.storage.store(
        new Blob([bytes], { type: "application/pdf" })
      );
      stored.push(pdfStorageId);

      const workspace: {
        revision: number;
        externalId: string;
        name: string;
        client: string;
        site: string;
        proposalNumber: string;
        estimator: string;
        system: string;
        projectStorageId?: Id<"_storage">;
      } | null = await ctx.runQuery(internal.takeoffWorkspaces.getDoc, {
        id: args.workspaceId,
      });
      if (!workspace) {
        throw new ConvexError({
          code: "WORKSPACE_NOT_FOUND",
          message: "Levantamento não encontrado.",
        });
      }

      let existingJson: string | null = null;
      if (workspace.projectStorageId) {
        const blob = await ctx.storage.get(workspace.projectStorageId);
        if (!blob) {
          throw new ConvexError({
            code: "STORAGE_NOT_FOUND",
            message: "Não foi possível ler o levantamento atual. Recarregue e tente novamente.",
          });
        }
        existingJson = await blob.text();
      }

      const linked = prepareLinkedProjectJson(
        workspace,
        existingJson,
        pdfStorageId,
        args.fileName
      );
      let projectStorageId = workspace.projectStorageId;
      if (!linked.unchanged) {
        projectStorageId = await ctx.storage.store(
          new Blob([linked.json], { type: "application/json" })
        );
        stored.push(projectStorageId);
      }
      if (!projectStorageId) {
        throw new ConvexError({
          code: "INVALID_WORKSPACE",
          message: "Falha ao gravar o arquivo do levantamento.",
        });
      }

      const result: {
        fileId: Id<"takeoffWorkspaceFiles">;
        fileName: string;
        sizeBytes: number;
        contentType: string;
        url: string | null;
        drawingId: string | null;
        drawingCount: number;
      } = await ctx.runMutation(internal.takeoffWorkspaces.commitAttachedPdf, {
        workspaceId: args.workspaceId,
        storageId: pdfStorageId,
        fileName: args.fileName,
        contentType: args.contentType,
        projectStorageId,
        expectedRevision: workspace.revision,
        previousProjectStorageId: workspace.projectStorageId,
        drawingId: linked.drawingId,
        drawingCount: linked.drawingCount,
      });
      return result;
    } catch (error) {
      await Promise.all(stored.map((id) => ctx.storage.delete(id).catch(() => undefined)));
      throw error;
    }
  },
});

export const commitAttachedPdf = internalMutation({
  args: {
    workspaceId: v.id("takeoffWorkspaces"),
    storageId: v.id("_storage"),
    fileName: v.string(),
    contentType: v.optional(v.string()),
    projectStorageId: v.id("_storage"),
    expectedRevision: v.number(),
    previousProjectStorageId: v.optional(v.id("_storage")),
    drawingId: v.string(),
    drawingCount: v.number(),
  },
  returns: attachTakeoffWorkspacePdfResultValidator,
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    requirePermission(user, "takeoff.use");
    return await commitTakeoffWorkspacePdf(ctx, user, args);
  },
});

export const getFileUrl = takeoffAppQuery({
  args: {
    workspaceId: v.id("takeoffWorkspaces"),
    storageId: v.id("_storage"),
  },
  returns: v.union(v.string(), v.null()),
  handler: async (ctx, { workspaceId, storageId }) =>
    await getTakeoffWorkspaceFileUrl(ctx, workspaceId, storageId),
});

export const save = takeoffAppMutation({
  args: {
    id: v.id("takeoffWorkspaces"),
    projectStorageId: v.id("_storage"),
    expectedRevision: v.optional(v.number()),
    ...takeoffWorkspaceMetadataInputValidator.fields,
  },
  returns: v.object({
    revision: v.number(),
    updatedAt: v.number(),
  }),
  handler: async (ctx, args) => await saveTakeoffWorkspace(ctx, ctx.user, args),
});

export const setArchived = takeoffAppMutation({
  args: {
    id: v.id("takeoffWorkspaces"),
    archived: v.boolean(),
  },
  returns: v.null(),
  handler: async (ctx, { id, archived }) => {
    await setTakeoffWorkspaceArchived(ctx, ctx.user, id, archived);
    return null;
  },
});

export const archive = takeoffAppMutation({
  args: {
    id: v.id("takeoffWorkspaces"),
  },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    await setTakeoffWorkspaceArchived(ctx, ctx.user, id, true);
    return null;
  },
});

export const restore = takeoffAppMutation({
  args: {
    id: v.id("takeoffWorkspaces"),
  },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    await setTakeoffWorkspaceArchived(ctx, ctx.user, id, false);
    return null;
  },
});

export const remove = takeoffAppMutation({
  args: {
    id: v.id("takeoffWorkspaces"),
  },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    await deleteTakeoffWorkspace(ctx, id);
    return null;
  },
});
