import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import {
  MAX_TAKEOFF_PDF_BYTES,
  MAX_TAKEOFF_PROJECT_JSON_BYTES,
  registerTakeoffWorkspacePdf,
} from "./takeoffWorkspaces";

/** Teto para PDF inline em `contentBase64` (cabe no limite de args do Convex/MCP). */
export const MAX_MCP_PDF_INLINE_BYTES = 3.5 * 1024 * 1024;

const FETCH_TIMEOUT_MS = 60_000;
const CLOUD_PDF_PREFIX = "cloud://";
const TAKEOFF_PROJECT_VERSION = 4;

const BLOCKED_HOSTS = new Set([
  "localhost",
  "127.0.0.1",
  "0.0.0.0",
  "::1",
  "metadata.google.internal",
]);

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

function decodeBase64(base64: string): Uint8Array<ArrayBuffer> {
  const clean = base64.replace(/\s+/g, "");
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(clean) || clean.length % 4 !== 0) {
    throw new ConvexError({
      code: "INVALID_CONTENT",
      message: "contentBase64 não é base64 válido.",
    });
  }
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function assertPdfMagic(bytes: Uint8Array): void {
  const head = new TextDecoder("latin1").decode(bytes.slice(0, 5));
  if (!head.startsWith("%PDF")) {
    throw new ConvexError({
      code: "INVALID_PDF",
      message: "O arquivo não é um PDF válido.",
    });
  }
}

function isPrivateIpv4(host: string): boolean {
  const parts = host.split(".").map((p) => Number(p));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return false;
  }
  const [a, b] = parts as [number, number, number, number];
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 192 && b === 168) ||
    (a === 172 && b >= 16 && b <= 31)
  );
}

/** Recusa http, hosts locais e IPs privados: o agente só aponta para um HTTPS público. */
export function assertSafePdfSourceUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new ConvexError({
      code: "INVALID_SOURCE_URL",
      message: "sourceUrl não é uma URL válida.",
    });
  }
  if (url.protocol !== "https:") {
    throw new ConvexError({
      code: "INVALID_SOURCE_URL",
      message: "sourceUrl precisa ser https.",
    });
  }
  const host = url.hostname.toLowerCase();
  if (
    BLOCKED_HOSTS.has(host) ||
    host.endsWith(".localhost") ||
    host.endsWith(".internal") ||
    host.endsWith(".local") ||
    host.includes(":") ||
    isPrivateIpv4(host)
  ) {
    throw new ConvexError({
      code: "INVALID_SOURCE_URL",
      message: "sourceUrl não pode apontar para um endereço local ou privado.",
    });
  }
  return url;
}

async function fetchPdfFromUrl(raw: string): Promise<Uint8Array<ArrayBuffer>> {
  const url = assertSafePdfSourceUrl(raw);
  const response = await fetch(url, {
    redirect: "follow",
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new ConvexError({
      code: "PDF_FETCH_FAILED",
      message: `Não foi possível baixar o PDF (HTTP ${response.status}).`,
    });
  }
  const contentType = (response.headers.get("content-type") ?? "").toLowerCase();
  if (contentType.includes("text/html")) {
    throw new ConvexError({
      code: "INVALID_PDF",
      message: "sourceUrl devolveu HTML, não um PDF.",
    });
  }
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_TAKEOFF_PDF_BYTES) {
    throw new ConvexError({
      code: "FILE_TOO_LARGE",
      message: "Planta PDF excede o limite máximo permitido.",
    });
  }
  const buffer = await response.arrayBuffer();
  if (buffer.byteLength > MAX_TAKEOFF_PDF_BYTES) {
    throw new ConvexError({
      code: "FILE_TOO_LARGE",
      message: "Planta PDF excede o limite máximo permitido.",
    });
  }
  const bytes = new Uint8Array(buffer);
  assertPdfMagic(bytes);
  return bytes;
}

export async function loadPdfBytes(args: {
  contentBase64?: string;
  sourceUrl?: string;
}): Promise<Uint8Array<ArrayBuffer>> {
  const hasB64 = Boolean(args.contentBase64?.trim());
  const hasUrl = Boolean(args.sourceUrl?.trim());
  if (hasB64 === hasUrl) {
    throw new ConvexError({
      code: "INVALID_PDF_SOURCE",
      message:
        "Informe o PDF em `contentBase64` (até 3,5 MiB) ou em `sourceUrl` (https, até 100 MiB) — um dos dois.",
    });
  }
  if (hasB64) {
    const bytes = decodeBase64(args.contentBase64!);
    if (bytes.byteLength > MAX_MCP_PDF_INLINE_BYTES) {
      throw new ConvexError({
        code: "FILE_TOO_LARGE",
        message:
          "PDF em contentBase64 excede 3,5 MiB; use sourceUrl (até 100 MiB), por exemplo o downloadUrl de read_sharepoint_file.",
      });
    }
    assertPdfMagic(bytes);
    return bytes;
  }
  return await fetchPdfFromUrl(args.sourceUrl!);
}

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
  fileName: string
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
    pages: [{ scale: null }],
  };

  let project: Record<string, unknown>;
  if (existingJsonText) {
    try {
      const parsed: unknown = JSON.parse(existingJsonText);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        project = newProjectEnvelope(workspace, drawing);
      } else {
        project = parsed as Record<string, unknown>;
        const drawings = asDrawingList(project.drawings);
        const already = drawings.find(
          (item) =>
            item !== null &&
            typeof item === "object" &&
            (item as { path?: unknown }).path === drawing.path
        );
        if (already && typeof already === "object" && "id" in already) {
          return {
            json: existingJsonText,
            drawingId: String((already as { id: unknown }).id),
            drawingCount: drawings.length,
            unchanged: true,
          };
        }
        drawings.push(drawing);
        project.drawings = drawings;
        if (!project.activeDrawingId) project.activeDrawingId = drawing.id;
        if (typeof project.version !== "number") project.version = TAKEOFF_PROJECT_VERSION;
      }
    } catch {
      project = newProjectEnvelope(workspace, drawing);
    }
  } else {
    project = newProjectEnvelope(workspace, drawing);
  }

  const json = JSON.stringify(project);
  if (new TextEncoder().encode(json).byteLength > MAX_TAKEOFF_PROJECT_JSON_BYTES) {
    throw new ConvexError({
      code: "FILE_TOO_LARGE",
      message: "Arquivo do levantamento excede o limite máximo permitido.",
    });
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
    contentType?: string;
    projectStorageId: Id<"_storage">;
    previousProjectStorageId?: Id<"_storage">;
    drawingId: string;
    drawingCount: number;
  }
): Promise<AttachTakeoffWorkspacePdfResult> {
  const workspace = await ctx.db.get("takeoffWorkspaces", input.workspaceId);
  if (!workspace) {
    await ctx.storage.delete(input.storageId).catch(() => undefined);
    if (input.projectStorageId !== input.previousProjectStorageId) {
      await ctx.storage.delete(input.projectStorageId).catch(() => undefined);
    }
    throw new ConvexError({
      code: "WORKSPACE_NOT_FOUND",
      message: "Levantamento não encontrado.",
    });
  }

  const registered = await registerTakeoffWorkspacePdf(ctx, user, {
    workspaceId: input.workspaceId,
    storageId: input.storageId,
    fileName: input.fileName,
    contentType: input.contentType ?? "application/pdf",
  });

  await ctx.db.patch("takeoffWorkspaces", input.workspaceId, {
    projectStorageId: input.projectStorageId,
    drawingCount: input.drawingCount,
    updatedAt: Date.now(),
    updatedByUserId: user._id,
  });

  if (
    input.previousProjectStorageId &&
    input.previousProjectStorageId !== input.projectStorageId
  ) {
    await ctx.storage.delete(input.previousProjectStorageId).catch(() => undefined);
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
