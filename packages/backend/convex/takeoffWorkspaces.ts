import { v } from "convex/values";
import { takeoffAppMutation, takeoffAppQuery } from "./lib/rbac";
import {
  createTakeoffWorkspace,
  deleteTakeoffWorkspace,
  getTakeoffWorkspace,
  getTakeoffWorkspaceFileUrl,
  listTakeoffWorkspaces,
  registerTakeoffWorkspacePdf,
  saveTakeoffWorkspace,
  setTakeoffWorkspaceArchived,
  takeoffWorkspaceDetailValidator,
  takeoffWorkspaceMetadataInputValidator,
  takeoffWorkspaceSummaryValidator,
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
    ...takeoffWorkspaceMetadataInputValidator.fields,
    projectStorageId: v.optional(v.id("_storage")),
  },
  returns: v.object({
    id: v.id("takeoffWorkspaces"),
    revision: v.number(),
  }),
  handler: async (ctx, args) =>
    await createTakeoffWorkspace(ctx, ctx.user, args),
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
    storageId: v.id("_storage"),
    fileName: v.string(),
    sizeBytes: v.number(),
    url: v.union(v.string(), v.null()),
  }),
  handler: async (ctx, args) =>
    await registerTakeoffWorkspacePdf(ctx, ctx.user, args),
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
