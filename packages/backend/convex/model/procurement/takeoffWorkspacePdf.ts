import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "../../_generated/dataModel";
import { notFound, ruleViolation } from "../../lib/domainErrors";
import type { MutationCtx } from "../../_generated/server";
import {
  deleteUnreferencedWorkspaceBlob,
  MAX_TAKEOFF_PROJECT_JSON_BYTES,
  registerTakeoffWorkspacePdf,
} from "./takeoffWorkspaces";

const CLOUD_PDF_PREFIX = "cloud://";
const TAKEOFF_PROJECT_VERSION = 4;

export const attachTakeoffWorkspacePdfArgs = {
  workspaceId: v.id("takeoffWorkspaces"),
  fileName: v.string(),
  contentBase64: v.optional(v.string()),
  sourceUrl: v.optional(v.string()),
};

export const attachTakeoffWorkspacePdfResultValidator = v.object({
  fileId: v.id("takeoffWorkspaceFiles"),
  fileName: v.string(),
  sizeBytes: v.number(),
  contentType: v.string(),
  url: v.union(v.string(), v.null()),
  drawingId: v.union(v.string(), v.null()),
  drawingCount: v.number(),
});

export type AttachTakeoffWorkspacePdfResult = {
  fileId: Id<"takeoffWorkspaceFiles">;
  fileName: string;
  sizeBytes: number;
  contentType: string;
  url: string | null;
  drawingId: string | null;
  drawingCount: number;
};

type DrawingRef = {
  id: string;
  path: string;
  name: string;
  pages: Array<{ scale: null }>;
};

export type WorkspaceIdentity = {
  externalId: string;
  name: string;
  client: string;
  site: string;
  proposalNumber: string;
  estimator: string;
  system: string;
};

function asDrawingList(value: unknown): unknown[] {
  return Array.isArray(value) ? [...value] : [];
}

function cloudPath(storageId: Id<"_storage">): string {
  return `${CLOUD_PDF_PREFIX}${storageId}`;
}

function newProjectEnvelope(
  workspace: WorkspaceIdentity,
  drawing: DrawingRef
): Record<string, unknown> {
  return {
    version: TAKEOFF_PROJECT_VERSION,
    id: workspace.externalId,
    name: workspace.name,
    client: workspace.client,
    site: workspace.site,
    proposalNumber: workspace.proposalNumber,
    estimator: workspace.estimator,
    system: workspace.system,
    drawings: [drawing],
    activeDrawingId: drawing.id,
    items: [],
    measurements: [],
    locations: [],
    zones: [],
  };
}

/**
 * Monta o JSON v4 do levantamento com a planta em `cloud://<storageId>`.
 * O blob é gravado na action (`ctx.storage.store`); a mutation só registra
 * o arquivo e aponta o workspace para o novo JSON.
 */
export function prepareLinkedProjectJson(
  workspace: WorkspaceIdentity,
  existingJsonText: string | null,
  pdfStorageId: Id<"_storage">,
  fileName: string,
  pageCount: number
): {
  json: string;
  drawingId: string;
  drawingCount: number;
  unchanged: boolean;
} {
  const drawing: DrawingRef = {
    id: crypto.randomUUID(),
    path: cloudPath(pdfStorageId),
    name: fileName,
    pages: Array.from({ length: pageCount }, () => ({ scale: null })),
  };

  let project: Record<string, unknown>;
  if (existingJsonText === null) {
    project = newProjectEnvelope(workspace, drawing);
  } else {
    let parsed: unknown;
    try {
      parsed = JSON.parse(existingJsonText);
    } catch {
      parsed = null;
    }
    // Never replace an unreadable project or silently discard older single-PDF formats.
    if (
      !parsed || typeof parsed !== "object" || Array.isArray(parsed) ||
      !("version" in parsed) || (parsed.version !== 3 && parsed.version !== TAKEOFF_PROJECT_VERSION) ||
      !("drawings" in parsed) || !Array.isArray(parsed.drawings)
    ) {
      throw ruleViolation("Abra e salve o levantamento no Takeoff Web antes de anexar uma planta.");
    }
    project = parsed as Record<string, unknown>;
    const drawings: unknown[] = parsed.drawings;
    const already = drawings.find(
      (item: unknown) => item && typeof item === "object" && "path" in item && item.path === drawing.path
    );
    if (already && typeof already === "object" && "id" in already) {
      return {
        json: existingJsonText,
        drawingId: String(already.id),
        drawingCount: drawings.length,
        unchanged: true,
      };
    }
    drawings.push(drawing);
    if (!project.activeDrawingId) project.activeDrawingId = drawing.id;
  }

  const json = JSON.stringify(project);
  if (new TextEncoder().encode(json).byteLength > MAX_TAKEOFF_PROJECT_JSON_BYTES) {
    throw ruleViolation("Arquivo do levantamento excede o limite máximo permitido.");
  }
  return {
    json,
    drawingId: drawing.id,
    drawingCount: asDrawingList(project.drawings).length,
    unchanged: false,
  };
}

export async function commitTakeoffWorkspacePdf(
  ctx: MutationCtx,
  user: Doc<"users">,
  input: {
    workspaceId: Id<"takeoffWorkspaces">;
    storageId: Id<"_storage">;
    fileName: string;
    projectStorageId: Id<"_storage">;
    expectedRevision: number;
    previousProjectStorageId?: Id<"_storage">;
    drawingId: string;
    drawingCount: number;
  }
): Promise<AttachTakeoffWorkspacePdfResult> {
  const workspace = await ctx.db.get("takeoffWorkspaces", input.workspaceId);
  if (!workspace) {
    throw notFound("Levantamento não encontrado.");
  }
  // The action reads and writes blobs outside this transaction. Only publish
  // the new file if nothing has replaced the source while it was being built.
  if (workspace.revision !== input.expectedRevision ||
      workspace.projectStorageId !== input.previousProjectStorageId) {
    throw new ConvexError({
      code: "WORKSPACE_CONFLICT",
      message: "O levantamento mudou durante o envio. Tente anexar a planta novamente.",
      currentRevision: workspace.revision,
    });
  }

  const registered = await registerTakeoffWorkspacePdf(ctx, user, {
    workspaceId: input.workspaceId,
    storageId: input.storageId,
    fileName: input.fileName,
    contentType: "application/pdf",
  });

  await ctx.db.patch("takeoffWorkspaces", input.workspaceId, {
    projectStorageId: input.projectStorageId,
    revision: workspace.revision + 1,
    drawingCount: input.drawingCount,
    updatedAt: Date.now(),
    updatedByUserId: user._id,
  });

  if (
    input.previousProjectStorageId &&
    input.previousProjectStorageId !== input.projectStorageId
  ) {
    await deleteUnreferencedWorkspaceBlob(ctx, input.previousProjectStorageId);
  }

  return {
    fileId: registered.id,
    fileName: registered.fileName,
    sizeBytes: registered.sizeBytes,
    contentType: "application/pdf",
    url: registered.url,
    drawingId: input.drawingId,
    drawingCount: input.drawingCount,
  };
}
