import { v } from "convex/values";
import { projectDocumentTechnicianAccess } from "./schema/engineering";
import {
  authedQuery,
  documentosAction,
  documentosMutation,
  documentosQuery,
  requirePermission,
  requireUser,
} from "./lib/rbac";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { internalMutation, internalQuery } from "./_generated/server";
import {
  commitAttachedProjectDocument,
  createProjectDocument,
  discardDocumentUpload,
  findProjectDocumentByExternalRef,
  listOfficeDocuments,
  listTechnicianDocuments,
  loadDocumentForUser,
  removeProjectDocument,
  resolveDocumentDownload,
  toFieldDocument,
  updateProjectDocument,
  upsertProjectDocument,
} from "./model/engineering/documents";
import {
  externalRefArgs,
  externalRefReturnFields,
  requiredExternalRefArgs,
} from "./model/kernel/externalRef";

// Documentos (PDF) da obra. A engenharia envia e decide quais técnicos de
// campo podem ver/baixar cada arquivo. Técnicos consomem via
// listForTechnician/getForTechnician (acesso filtrado por documento).
//
// O arquivo em si nunca é exposto por URL direta do storage: o download passa
// pelo endpoint HTTP autenticado (`GET /project-documents/:id`, em http.ts),
// que reavalia o acesso a cada pedido — revogar o acesso revoga o download.

// ---------------------------------------------------------------------------
// Validators compartilhados
// ---------------------------------------------------------------------------

const fieldDocumentValidator = v.object({
  _id: v.id("projectDocuments"),
  projectId: v.id("projects"),
  name: v.string(),
  description: v.union(v.string(), v.null()),
  fileName: v.string(),
  contentType: v.string(),
  sizeBytes: v.number(),
  createdAt: v.number(),
  updatedAt: v.union(v.number(), v.null()),
});

const officeDocumentValidator = v.object({
  _id: v.id("projectDocuments"),
  projectId: v.id("projects"),
  name: v.string(),
  description: v.union(v.string(), v.null()),
  fileName: v.string(),
  contentType: v.string(),
  sizeBytes: v.number(),
  technicianAccess: projectDocumentTechnicianAccess,
  allowedTechnicians: v.array(
    v.object({ _id: v.id("users"), name: v.string() })
  ),
  uploadedBy: v.union(
    v.object({ _id: v.id("users"), name: v.string() }),
    v.null()
  ),
  ...externalRefReturnFields,
  createdAt: v.number(),
  updatedAt: v.union(v.number(), v.null()),
});

// ---------------------------------------------------------------------------
// Escritório (engenharia)
// ---------------------------------------------------------------------------

export const generateUploadUrl = documentosMutation({
  args: {},
  returns: v.string(),
  handler: async (ctx) => {
    return await ctx.storage.generateUploadUrl();
  },
});

/**
 * Apaga um arquivo recém-enviado cujo cadastro falhou (nome inválido, obra
 * arquivada…). Só remove arquivos ainda não vinculados a um documento, para
 * nunca apagar o PDF de um documento existente.
 */
export const discardUpload = documentosMutation({
  args: { storageId: v.id("_storage") },
  returns: v.null(),
  handler: async (ctx, args) => {
    await discardDocumentUpload(ctx, args.storageId);
    return null;
  },
});

const documentFieldArgs = {
  projectId: v.id("projects"),
  storageId: v.id("_storage"),
  name: v.string(),
  description: v.optional(v.string()),
  technicianAccess: projectDocumentTechnicianAccess,
  allowedTechnicianIds: v.optional(v.array(v.id("users"))),
};

export const create = documentosMutation({
  args: { ...documentFieldArgs, ...externalRefArgs },
  returns: v.id("projectDocuments"),
  handler: async (ctx, args) => {
    return await createProjectDocument(ctx, ctx.user, args);
  },
});

/**
 * Cadastra o documento desta referência externa (`externalSource` +
 * `externalId`, ex.: "CO" + "26.37787"). Se ele já existe na obra, o PDF
 * recém-enviado é descartado e o id existente volta com `created: false`.
 * Para automações: reenviar o mesmo anexo não duplica o documento.
 */
export const upsert = documentosMutation({
  args: { ...documentFieldArgs, ...requiredExternalRefArgs },
  returns: v.object({
    documentId: v.id("projectDocuments"),
    created: v.boolean(),
  }),
  handler: async (ctx, args) => {
    return await upsertProjectDocument(ctx, ctx.user, args);
  },
});

// ---------------------------------------------------------------------------
// Anexo por conteúdo ou URL (MCP): sem URL de upload nem id de storage
// ---------------------------------------------------------------------------

const attachedDocumentResult = v.object({
  documentId: v.id("projectDocuments"),
  created: v.boolean(),
});

type AttachedDocumentResult = {
  documentId: Id<"projectDocuments">;
  created: boolean;
};

const attachedDocumentFieldArgs = {
  projectId: v.id("projects"),
  name: v.string(),
  description: v.optional(v.string()),
  /** Quem do campo vê o documento; padrão "none" (só o escritório). */
  technicianAccess: v.optional(projectDocumentTechnicianAccess),
  allowedTechnicianIds: v.optional(v.array(v.id("users"))),
  ...externalRefArgs,
};

/**
 * Cadastra um documento a partir do PDF em base64 (até 3,5 MiB) ou de uma URL
 * https (até 32 MiB). Com referência externa, um documento já cadastrado na
 * obra volta com `created: false`, sem baixar o arquivo de novo.
 */
export const attachPdf = documentosAction({
  args: {
    ...attachedDocumentFieldArgs,
    contentBase64: v.optional(v.string()),
    sourceUrl: v.optional(v.string()),
  },
  returns: attachedDocumentResult,
  handler: async (ctx, args): Promise<AttachedDocumentResult> =>
    await ctx.runAction(internal.projectDocumentUploads.attachPdf, args),
});

export const findAttached = internalQuery({
  args: { projectId: v.id("projects"), ...externalRefArgs },
  returns: v.union(v.id("projectDocuments"), v.null()),
  handler: async (ctx, args) => {
    return await findProjectDocumentByExternalRef(ctx, args);
  },
});

export const commitAttachedPdf = internalMutation({
  args: { ...attachedDocumentFieldArgs, storageId: v.id("_storage") },
  returns: attachedDocumentResult,
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    requirePermission(user, "documentos.write");
    return await commitAttachedProjectDocument(ctx, user, {
      ...args,
      technicianAccess: args.technicianAccess ?? "none",
    });
  },
});

export const update = documentosMutation({
  args: {
    documentId: v.id("projectDocuments"),
    name: v.optional(v.string()),
    description: v.optional(v.union(v.string(), v.null())),
    technicianAccess: v.optional(projectDocumentTechnicianAccess),
    allowedTechnicianIds: v.optional(v.array(v.id("users"))),
    ...externalRefArgs,
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await updateProjectDocument(ctx, ctx.user, args);
    return null;
  },
});

export const remove = documentosMutation({
  args: { documentId: v.id("projectDocuments") },
  returns: v.null(),
  handler: async (ctx, args) => {
    await removeProjectDocument(ctx, ctx.user, args.documentId);
    return null;
  },
});

export const listByProject = documentosQuery({
  args: { projectId: v.id("projects") },
  returns: v.array(officeDocumentValidator),
  handler: async (ctx, args) => {
    return await listOfficeDocuments(ctx, args.projectId);
  },
});

// ---------------------------------------------------------------------------
// Campo (técnico atribuído ou staff)
// ---------------------------------------------------------------------------

export const listForTechnician = authedQuery({
  args: { projectId: v.id("projects") },
  returns: v.array(fieldDocumentValidator),
  handler: async (ctx, args) =>
    await listTechnicianDocuments(ctx, ctx.user, args.projectId),
});

export const getForTechnician = authedQuery({
  args: { documentId: v.id("projectDocuments") },
  returns: v.union(fieldDocumentValidator, v.null()),
  handler: async (ctx, args) => {
    const document = await loadDocumentForUser(ctx, ctx.user, args.documentId);
    return document ? toFieldDocument(document) : null;
  },
});

// ---------------------------------------------------------------------------
// Download autenticado (usado pelo endpoint HTTP em http.ts)
// ---------------------------------------------------------------------------

/**
 * Resolve o arquivo a servir para o usuário autenticado na requisição HTTP.
 * Reaplica a regra de acesso a cada download. Lança "Not authenticated" sem
 * sessão e "Acesso negado…" quando o usuário perdeu o acesso.
 */
export const resolveDownload = internalQuery({
  args: { documentId: v.id("projectDocuments") },
  returns: v.union(
    v.object({
      storageId: v.id("_storage"),
      fileName: v.string(),
      contentType: v.string(),
    }),
    v.null()
  ),
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    return await resolveDocumentDownload(ctx, user, args.documentId);
  },
});
