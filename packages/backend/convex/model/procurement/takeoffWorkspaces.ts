import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { ruleViolation } from "../../lib/domainErrors";

/** Limite de tamanho aceito para uma planta PDF enviada ao workspace (100 MiB). */
export const MAX_TAKEOFF_PDF_BYTES = 100 * 1024 * 1024;

/** Limite de tamanho aceito para o JSON salvo de um levantamento (25 MiB). */
export const MAX_TAKEOFF_PROJECT_JSON_BYTES = 25 * 1024 * 1024;

const MAX_LIST_WORKSPACES = 200;
const MAX_WORKSPACE_FILES = 500;

export const takeoffWorkspaceFileValidator = v.object({
  id: v.id("takeoffWorkspaceFiles"),
  storageId: v.id("_storage"),
  fileName: v.string(),
  sizeBytes: v.number(),
  contentType: v.string(),
  url: v.union(v.string(), v.null()),
  createdAt: v.number(),
});

export const takeoffWorkspaceSummaryValidator = v.object({
  id: v.id("takeoffWorkspaces"),
  name: v.string(),
  client: v.string(),
  site: v.string(),
  proposalNumber: v.string(),
  estimator: v.string(),
  system: v.string(),
  externalId: v.string(),
  drawingCount: v.number(),
  itemCount: v.number(),
  revision: v.number(),
  archivedAt: v.optional(v.number()),
  createdAt: v.number(),
  createdByUserId: v.id("users"),
  createdByName: v.string(),
  updatedAt: v.number(),
  updatedByUserId: v.id("users"),
  updatedByName: v.string(),
});

export const takeoffWorkspaceDetailValidator = v.object({
  ...takeoffWorkspaceSummaryValidator.fields,
  projectStorageId: v.optional(v.id("_storage")),
  projectUrl: v.union(v.string(), v.null()),
  files: v.array(takeoffWorkspaceFileValidator),
});

export const takeoffWorkspaceMetadataInputValidator = v.object({
  name: v.string(),
  client: v.string(),
  site: v.string(),
  proposalNumber: v.string(),
  estimator: v.string(),
  system: v.string(),
  externalId: v.string(),
  drawingCount: v.number(),
  itemCount: v.number(),
});

/** Create via MCP/UI: metadata may be omitted; the model fills defaults. */
export const takeoffWorkspaceCreateInputValidator = v.object({
  name: v.optional(v.string()),
  client: v.optional(v.string()),
  site: v.optional(v.string()),
  proposalNumber: v.optional(v.string()),
  estimator: v.optional(v.string()),
  system: v.optional(v.string()),
  externalId: v.optional(v.string()),
  drawingCount: v.optional(v.number()),
  itemCount: v.optional(v.number()),
});

/** Patch metadata of an existing workspace; omitted fields stay as they are. `externalId` is fixed at creation. */
export const takeoffWorkspaceUpdateInputValidator = v.object({
  name: v.optional(v.string()),
  client: v.optional(v.string()),
  site: v.optional(v.string()),
  proposalNumber: v.optional(v.string()),
  estimator: v.optional(v.string()),
  system: v.optional(v.string()),
});

function trimField(value: string, maxLen: number): string {
  return value.trim().slice(0, maxLen);
}

function newExternalId(): string {
  return crypto.randomUUID();
}

function sanitizeMetadata(input: {
  name: string;
  client: string;
  site: string;
  proposalNumber: string;
  estimator: string;
  system: string;
  externalId: string;
  drawingCount: number;
  itemCount: number;
}) {
  const name = trimField(input.name, 200) || "Sem título";
  const externalId = trimField(input.externalId, 120);
  if (!externalId) {
    throw new ConvexError({
      code: "INVALID_WORKSPACE",
      message: "O identificador do levantamento é obrigatório.",
    });
  }
  return {
    name,
    client: trimField(input.client, 200),
    site: trimField(input.site, 200),
    proposalNumber: trimField(input.proposalNumber, 80),
    estimator: trimField(input.estimator, 120),
    system: trimField(input.system, 160),
    externalId,
    drawingCount: Math.max(0, Math.floor(input.drawingCount)),
    itemCount: Math.max(0, Math.floor(input.itemCount)),
  };
}

async function resolveUserNames(
  ctx: QueryCtx | MutationCtx,
  userIds: Iterable<Id<"users">>
): Promise<Map<string, string>> {
  const unique = new Set<Id<"users">>();
  for (const id of userIds) unique.add(id);
  const map = new Map<string, string>();
  await Promise.all(
    Array.from(unique).map(async (id) => {
      const user = await ctx.db.get("users", id);
      map.set(id, user?.name || user?.email || "Usuário");
    })
  );
  return map;
}

function toSummary(
  doc: Doc<"takeoffWorkspaces">,
  names: Map<string, string>
) {
  return {
    id: doc._id,
    name: doc.name,
    client: doc.client,
    site: doc.site,
    proposalNumber: doc.proposalNumber,
    estimator: doc.estimator,
    system: doc.system,
    externalId: doc.externalId,
    drawingCount: doc.drawingCount,
    itemCount: doc.itemCount,
    revision: doc.revision,
    archivedAt: doc.archivedAt,
    createdAt: doc.createdAt,
    createdByUserId: doc.createdByUserId,
    createdByName: names.get(doc.createdByUserId) ?? "Usuário",
    updatedAt: doc.updatedAt,
    updatedByUserId: doc.updatedByUserId,
    updatedByName: names.get(doc.updatedByUserId) ?? "Usuário",
  };
}

async function assertStoredBlob(
  ctx: MutationCtx,
  storageId: Id<"_storage">,
  maxBytes: number,
  label: string
): Promise<{ size: number; contentType: string | undefined }> {
  const meta = await ctx.db.system.get("_storage", storageId);
  if (!meta) {
    throw new ConvexError({
      code: "STORAGE_NOT_FOUND",
      message: `${label} não encontrado no armazenamento.`,
    });
  }
  if (meta.size > maxBytes) {
    await ctx.storage.delete(storageId).catch(() => undefined);
    throw new ConvexError({
      code: "FILE_TOO_LARGE",
      message: `${label} excede o limite máximo permitido.`,
    });
  }
  return { size: meta.size, contentType: meta.contentType };
}

export async function listTakeoffWorkspaces(
  ctx: QueryCtx,
  includeArchived = false
) {
  const rows = includeArchived
    ? await ctx.db
        .query("takeoffWorkspaces")
        .withIndex("by_updated_at")
        .order("desc")
        .take(MAX_LIST_WORKSPACES)
    : await ctx.db
        .query("takeoffWorkspaces")
        .withIndex("by_archived_updated", (q) => q.eq("archivedAt", undefined))
        .order("desc")
        .take(MAX_LIST_WORKSPACES);

  const userIds: Id<"users">[] = [];
  for (const row of rows) {
    userIds.push(row.createdByUserId, row.updatedByUserId);
  }
  const names = await resolveUserNames(ctx, userIds);
  return rows.map((row) => toSummary(row, names));
}

export async function getTakeoffWorkspace(
  ctx: QueryCtx,
  id: Id<"takeoffWorkspaces">
) {
  const doc = await ctx.db.get("takeoffWorkspaces", id);
  if (!doc) {
    throw new ConvexError({
      code: "WORKSPACE_NOT_FOUND",
      message: "Levantamento não encontrado.",
    });
  }

  const [names, projectUrl, fileRows] = await Promise.all([
    resolveUserNames(ctx, [doc.createdByUserId, doc.updatedByUserId]),
    doc.projectStorageId ? ctx.storage.getUrl(doc.projectStorageId) : null,
    ctx.db
      .query("takeoffWorkspaceFiles")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", id))
      .take(MAX_WORKSPACE_FILES),
  ]);

  const files = await Promise.all(
    fileRows.map(async (f) => ({
      id: f._id,
      storageId: f.storageId,
      fileName: f.fileName,
      sizeBytes: f.sizeBytes,
      contentType: f.contentType,
      url: await ctx.storage.getUrl(f.storageId),
      createdAt: f.createdAt,
    }))
  );

  return {
    ...toSummary(doc, names),
    projectStorageId: doc.projectStorageId,
    projectUrl,
    files,
  };
}

export async function createTakeoffWorkspace(
  ctx: MutationCtx,
  user: Doc<"users">,
  input: {
    name?: string;
    client?: string;
    site?: string;
    proposalNumber?: string;
    estimator?: string;
    system?: string;
    externalId?: string;
    drawingCount?: number;
    itemCount?: number;
    projectStorageId?: Id<"_storage">;
  }
) {
  const clean = sanitizeMetadata({
    name: input.name ?? "",
    client: input.client ?? "",
    site: input.site ?? "",
    proposalNumber: input.proposalNumber ?? "",
    estimator: input.estimator?.trim() ? input.estimator : (user.name ?? ""),
    system: input.system ?? "",
    externalId: input.externalId?.trim() ? input.externalId : newExternalId(),
    drawingCount: input.drawingCount ?? 0,
    itemCount: input.itemCount ?? 0,
  });
  if (input.projectStorageId) {
    await assertStoredBlob(
      ctx,
      input.projectStorageId,
      MAX_TAKEOFF_PROJECT_JSON_BYTES,
      "Arquivo do levantamento"
    );
  }
  const now = Date.now();
  const id = await ctx.db.insert("takeoffWorkspaces", {
    ...clean,
    projectStorageId: input.projectStorageId,
    revision: 1,
    createdAt: now,
    createdByUserId: user._id,
    updatedAt: now,
    updatedByUserId: user._id,
  });
  return { id, revision: 1 };
}

export async function saveTakeoffWorkspace(
  ctx: MutationCtx,
  user: Doc<"users">,
  input: {
    id: Id<"takeoffWorkspaces">;
    projectStorageId: Id<"_storage">;
    expectedRevision?: number;
    name: string;
    client: string;
    site: string;
    proposalNumber: string;
    estimator: string;
    system: string;
    externalId: string;
    drawingCount: number;
    itemCount: number;
  }
) {
  const existing = await ctx.db.get("takeoffWorkspaces", input.id);
  if (!existing) {
    await ctx.storage.delete(input.projectStorageId).catch(() => undefined);
    throw new ConvexError({
      code: "WORKSPACE_NOT_FOUND",
      message: "Levantamento não encontrado.",
    });
  }
  if (
    input.expectedRevision !== undefined &&
    existing.revision !== input.expectedRevision
  ) {
    await ctx.storage.delete(input.projectStorageId).catch(() => undefined);
    throw new ConvexError({
      code: "WORKSPACE_CONFLICT",
      message:
        "Este levantamento foi alterado em outra aba ou por outro usuário. Recarregue antes de salvar novamente.",
      currentRevision: existing.revision,
    });
  }

  await assertStoredBlob(
    ctx,
    input.projectStorageId,
    MAX_TAKEOFF_PROJECT_JSON_BYTES,
    "Arquivo do levantamento"
  );

  const clean = sanitizeMetadata(input);
  const nextRevision = existing.revision + 1;
  const now = Date.now();
  const previousStorageId = existing.projectStorageId;

  await ctx.db.patch("takeoffWorkspaces", input.id, {
    ...clean,
    projectStorageId: input.projectStorageId,
    revision: nextRevision,
    updatedAt: now,
    updatedByUserId: user._id,
  });

  if (previousStorageId && previousStorageId !== input.projectStorageId) {
    await deleteProjectBlobIfUnreferenced(ctx, previousStorageId);
  }

  return { revision: nextRevision, updatedAt: now };
}

export async function updateTakeoffWorkspace(
  ctx: MutationCtx,
  user: Doc<"users">,
  input: {
    id: Id<"takeoffWorkspaces">;
    name?: string;
    client?: string;
    site?: string;
    proposalNumber?: string;
    estimator?: string;
    system?: string;
  }
) {
  const existing = await ctx.db.get("takeoffWorkspaces", input.id);
  if (!existing) {
    throw new ConvexError({
      code: "WORKSPACE_NOT_FOUND",
      message: "Levantamento não encontrado.",
    });
  }
  const clean = sanitizeMetadata({
    name: input.name ?? existing.name,
    client: input.client ?? existing.client,
    site: input.site ?? existing.site,
    proposalNumber: input.proposalNumber ?? existing.proposalNumber,
    estimator: input.estimator ?? existing.estimator,
    system: input.system ?? existing.system,
    externalId: existing.externalId,
    drawingCount: existing.drawingCount,
    itemCount: existing.itemCount,
  });
  const changed = (Object.keys(clean) as (keyof typeof clean)[]).some(
    (key) => clean[key] !== existing[key]
  );
  if (!changed) {
    return { id: input.id, revision: existing.revision, updatedAt: existing.updatedAt };
  }
  const updatedAt = Date.now();
  const revision = existing.revision + 1;
  await ctx.db.patch("takeoffWorkspaces", input.id, {
    ...clean,
    revision,
    updatedAt,
    updatedByUserId: user._id,
  });
  return { id: input.id, revision, updatedAt };
}

export async function registerTakeoffWorkspacePdf(
  ctx: MutationCtx,
  user: Doc<"users">,
  input: {
    workspaceId: Id<"takeoffWorkspaces">;
    storageId: Id<"_storage">;
    fileName: string;
    contentType?: string;
  }
) {
  const workspace = await ctx.db.get("takeoffWorkspaces", input.workspaceId);
  if (!workspace) {
    await ctx.storage.delete(input.storageId).catch(() => undefined);
    throw new ConvexError({
      code: "WORKSPACE_NOT_FOUND",
      message: "Levantamento não encontrado.",
    });
  }

  const blob = await assertStoredBlob(
    ctx,
    input.storageId,
    MAX_TAKEOFF_PDF_BYTES,
    "Planta PDF"
  );

  const existing = await ctx.db
    .query("takeoffWorkspaceFiles")
    .withIndex("by_workspace_storage", (q) =>
      q.eq("workspaceId", input.workspaceId).eq("storageId", input.storageId)
    )
    .unique();

  const url = await ctx.storage.getUrl(input.storageId);
  if (existing) {
    return {
      id: existing._id,
      storageId: existing.storageId,
      fileName: existing.fileName,
      sizeBytes: existing.sizeBytes,
      url,
    };
  }

  const counted = await ctx.db
    .query("takeoffWorkspaceFiles")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", input.workspaceId))
    .take(MAX_WORKSPACE_FILES);
  if (counted.length >= MAX_WORKSPACE_FILES) {
    await ctx.storage.delete(input.storageId).catch(() => undefined);
    throw ruleViolation("Este levantamento já tem o máximo de 500 plantas anexadas.");
  }

  const fileName = trimField(input.fileName, 260) || "planta.pdf";
  const contentType =
    trimField(input.contentType ?? blob.contentType ?? "application/pdf", 120) ||
    "application/pdf";
  const fileId = await ctx.db.insert("takeoffWorkspaceFiles", {
    workspaceId: input.workspaceId,
    storageId: input.storageId,
    fileName,
    sizeBytes: blob.size,
    contentType,
    uploadedByUserId: user._id,
    createdAt: Date.now(),
  });

  return {
    id: fileId,
    storageId: input.storageId,
    fileName,
    sizeBytes: blob.size,
    url,
  };
}

export async function getTakeoffWorkspaceFileUrl(
  ctx: QueryCtx,
  workspaceId: Id<"takeoffWorkspaces">,
  storageId: Id<"_storage">
): Promise<string | null> {
  const file = await ctx.db
    .query("takeoffWorkspaceFiles")
    .withIndex("by_workspace_storage", (q) =>
      q.eq("workspaceId", workspaceId).eq("storageId", storageId)
    )
    .unique();
  if (!file) {
    throw new ConvexError({
      code: "FILE_NOT_FOUND",
      message: "Planta não encontrada neste levantamento.",
    });
  }
  return await ctx.storage.getUrl(storageId);
}

export async function setTakeoffWorkspaceArchived(
  ctx: MutationCtx,
  user: Doc<"users">,
  id: Id<"takeoffWorkspaces">,
  archived: boolean
) {
  const existing = await ctx.db.get("takeoffWorkspaces", id);
  if (!existing) {
    throw new ConvexError({
      code: "WORKSPACE_NOT_FOUND",
      message: "Levantamento não encontrado.",
    });
  }
  const isArchived = existing.archivedAt !== undefined;
  if (archived === isArchived) return;
  await ctx.db.patch("takeoffWorkspaces", id, {
    archivedAt: archived ? Date.now() : undefined,
    updatedAt: Date.now(),
    updatedByUserId: user._id,
  });
}

export async function deleteProjectBlobIfUnreferenced(
  ctx: MutationCtx,
  storageId: Id<"_storage">
) {
  const stillUsed = await ctx.db
    .query("takeoffWorkspaces")
    .withIndex("by_project_storage", (q) => q.eq("projectStorageId", storageId))
    .first();
  if (!stillUsed) {
    await ctx.storage.delete(storageId).catch(() => undefined);
  }
}

export async function deleteTakeoffWorkspace(
  ctx: MutationCtx,
  id: Id<"takeoffWorkspaces">
) {
  const existing = await ctx.db.get("takeoffWorkspaces", id);
  if (!existing) return;

  for (;;) {
    const files = await ctx.db
      .query("takeoffWorkspaceFiles")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", id))
      .take(MAX_WORKSPACE_FILES);
    if (files.length === 0) break;
    for (const file of files) {
      await ctx.db.delete("takeoffWorkspaceFiles", file._id);
      // Só apaga o blob do storage se nenhum outro workspace referenciar o mesmo storageId.
      const otherRef = await ctx.db
        .query("takeoffWorkspaceFiles")
        .withIndex("by_storage_id", (q) => q.eq("storageId", file.storageId))
        .first();
      if (!otherRef) {
        await ctx.storage.delete(file.storageId).catch(() => undefined);
      }
    }
  }

  const projectStorageId = existing.projectStorageId;
  await ctx.db.delete("takeoffWorkspaces", id);
  if (projectStorageId) {
    await deleteProjectBlobIfUnreferenced(ctx, projectStorageId);
  }
}
