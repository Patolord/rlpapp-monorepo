import { v } from "convex/values";
import { internal } from "./_generated/api";
import { internalMutation, internalQuery } from "./_generated/server";
import {
  takeoffAppAction,
  takeoffAppReadAction,
  takeoffAppMutation,
  takeoffAppQuery,
  requireUser,
  requirePermission,
} from "./lib/rbac";
import { listTakeoffCatalog } from "./model/procurement/takeoffCatalog";
import {
  type BudgetResult,
  budgetResultValidator,
  commitSubmittedProject,
  type ExportXlsxResult,
  exportXlsxArgs,
  exportXlsxResultValidator,
  getBudgetArgs,
  submitQuantitiesArgs,
  type SubmitQuantitiesResult,
  submitQuantitiesResultValidator,
  toWorkspaceMaterials,
  workspaceMaterialValidator,
} from "./model/procurement/takeoffWorkspaceAgent";
import {
  attachTakeoffWorkspacePdfResultValidator,
  commitTakeoffWorkspacePdf,
  type AttachTakeoffWorkspacePdfResult,
  attachTakeoffWorkspacePdfArgs,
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
 * 32 MiB, p.ex. o `downloadUrl` de `read_sharepoint_file`).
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

// Keep the public validators visible to the MCP catalog. Large files are
// downloaded and stored entirely in the Node action, never passed as args.
export const attachPdf = takeoffAppAction({
  args: attachTakeoffWorkspacePdfArgs,
  returns: attachTakeoffWorkspacePdfResultValidator,
  handler: async (ctx, args): Promise<AttachTakeoffWorkspacePdfResult> =>
    await ctx.runAction(internal.takeoffWorkspaceUploads.attachPdf, args),
});

export const commitAttachedPdf = internalMutation({
  args: {
    workspaceId: v.id("takeoffWorkspaces"),
    storageId: v.id("_storage"),
    fileName: v.string(),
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

/**
 * Marcações, linhas e perguntas de um agente de fora. Entram como sugestões a
 * revisar no editor; as medidas saem da escala da página e os preços do
 * catálogo, nunca do agente.
 */
export const submitQuantities = takeoffAppAction({
  args: submitQuantitiesArgs,
  returns: submitQuantitiesResultValidator,
  handler: async (ctx, args): Promise<SubmitQuantitiesResult> =>
    await ctx.runAction(internal.takeoffWorkspaceBudget.submitQuantities, args),
});

/** O orçamento como dados: abas, ambientes, linhas, totais e o que falta decidir. */
export const getBudget = takeoffAppReadAction({
  args: getBudgetArgs,
  returns: budgetResultValidator,
  handler: async (ctx, args): Promise<BudgetResult> =>
    await ctx.runAction(internal.takeoffWorkspaceBudget.getBudget, args),
});

/** A Planilha Orçamentária em Excel, por um link que vale uma hora. */
export const exportXlsx = takeoffAppReadAction({
  args: exportXlsxArgs,
  returns: exportXlsxResultValidator,
  handler: async (ctx, args): Promise<ExportXlsxResult> =>
    await ctx.runAction(internal.takeoffWorkspaceBudget.exportXlsx, args),
});

export const catalogForAgent = internalQuery({
  args: {},
  returns: v.array(workspaceMaterialValidator),
  handler: async (ctx) => toWorkspaceMaterials(await listTakeoffCatalog(ctx, Date.now())),
});

export const commitSubmission = internalMutation({
  args: {
    workspaceId: v.id("takeoffWorkspaces"),
    projectStorageId: v.id("_storage"),
    expectedRevision: v.number(),
    previousProjectStorageId: v.optional(v.id("_storage")),
    itemCount: v.number(),
  },
  returns: v.number(),
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    requirePermission(user, "takeoff.use");
    return await commitSubmittedProject(ctx, user, args);
  },
});

export const deleteExportedXlsx = internalMutation({
  args: { storageId: v.id("_storage") },
  returns: v.null(),
  handler: async (ctx, { storageId }) => {
    await ctx.storage.delete(storageId);
    return null;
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
