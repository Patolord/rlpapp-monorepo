import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import { ConvexError } from "convex/values";
import { useStore } from "../store";
import {
  createWorkspaceAsUser,
  generateWorkspaceUploadUrlAsUser,
  getWorkspaceAsUser,
  getWorkspaceFileUrlAsUser,
  refusalMessage,
  registerWorkspacePdfAsUser,
  saveWorkspaceAsUser,
} from "./account/convex";
import { identityForSave, withIdentityOf } from "./appLink";
import { chooseDialog } from "./dialogs";
import { emptyProject, migrateProject, type Project } from "./types";
import { getWebHost } from "./webHost";
import {
  clearRememberedCloudPdfs,
  cloudPdfPath,
  cloudPdfStorageId,
  getCachedPdfBytes,
  getRememberedCloudPdfUrl,
  isCloudPdfPath,
  putCachedPdfBytes,
  rememberCloudPdf,
} from "./webPdfCache";

/** Active cloud workspace tracked in web mode (id + optimistic revision). */
export interface ActiveWebWorkspace {
  id: string;
  revision: number;
}

let activeWorkspace: ActiveWebWorkspace | null = null;
let saveInFlight: Promise<boolean> | null = null;

export function getActiveWebWorkspace(): ActiveWebWorkspace | null {
  return activeWorkspace;
}

export function setActiveWebWorkspace(ws: ActiveWebWorkspace | null): void {
  activeWorkspace = ws;
}

export function resetWebWorkspaceSession(): void {
  activeWorkspace = null;
  clearRememberedCloudPdfs();
}

function workspaceMeta(project: Project) {
  return {
    name: project.name.trim() || "Sem título",
    client: project.client,
    site: project.site,
    proposalNumber: project.proposalNumber,
    estimator: project.estimator,
    system: project.system,
    externalId: project.id || crypto.randomUUID(),
    drawingCount: project.drawings.length,
    itemCount: project.items.length,
  };
}

/** Same caps as `sanitizeMetadata` in the Convex takeoffWorkspaces model. */
export const WORKSPACE_TEXT_LIMITS = {
  name: 200,
  client: 200,
  site: 200,
  proposalNumber: 80,
  estimator: 120,
  system: 160,
} as const;

/**
 * Keep the saved JSON value when the workspace row is only its truncated form.
 * A real MCP/metadata edit (workspace text that is not that prefix) wins.
 */
export function overlayWorkspaceText(saved: string, fromWorkspace: string, maxLen: number): string {
  if (saved.trim().slice(0, maxLen) === fromWorkspace) return saved;
  return fromWorkspace;
}

export function overlayWorkspaceIdentity(
  saved: {
    id?: string;
    name: string;
    client: string;
    site: string;
    proposalNumber: string;
    estimator: string;
    system: string;
  },
  workspace: {
    externalId: string;
    name: string;
    client: string;
    site: string;
    proposalNumber: string;
    estimator: string;
    system: string;
  },
) {
  return {
    id: saved.id || workspace.externalId,
    name: overlayWorkspaceText(saved.name, workspace.name, WORKSPACE_TEXT_LIMITS.name),
    client: overlayWorkspaceText(saved.client, workspace.client, WORKSPACE_TEXT_LIMITS.client),
    site: overlayWorkspaceText(saved.site, workspace.site, WORKSPACE_TEXT_LIMITS.site),
    proposalNumber: overlayWorkspaceText(
      saved.proposalNumber,
      workspace.proposalNumber,
      WORKSPACE_TEXT_LIMITS.proposalNumber,
    ),
    estimator: overlayWorkspaceText(
      saved.estimator,
      workspace.estimator,
      WORKSPACE_TEXT_LIMITS.estimator,
    ),
    system: overlayWorkspaceText(saved.system, workspace.system, WORKSPACE_TEXT_LIMITS.system),
  };
}

/** Upload a Blob to Convex Storage and return its `storageId`. */
export async function uploadBlobToConvex(blob: Blob): Promise<string> {
  const uploadUrl = await generateWorkspaceUploadUrlAsUser();
  const res = await fetch(uploadUrl, {
    method: "POST",
    headers: { "Content-Type": blob.type || "application/octet-stream" },
    body: blob,
  });
  if (!res.ok) {
    throw new Error(`Falha no envio do arquivo (HTTP ${res.status})`);
  }
  const json = (await res.json()) as { storageId?: unknown };
  if (typeof json.storageId !== "string" || !json.storageId) {
    throw new Error("Resposta inválida do armazenamento ao enviar arquivo");
  }
  return json.storageId;
}

/**
 * Ensure the current web project is backed by a Convex `takeoffWorkspaces` row.
 * Creates one immediately if none exists yet and updates the URL via `webHost`.
 */
export async function ensureWebWorkspace(project?: Project): Promise<ActiveWebWorkspace> {
  if (activeWorkspace) return activeWorkspace;
  const store = useStore.getState();
  const base = project ?? store.project;
  const normalized = identityForSave(base, "save", false);
  if (normalized !== base && !project) {
    store.setIdentity({ id: normalized.id, sentToApp: normalized.sentToApp });
  }
  const blob = new Blob([JSON.stringify(normalized)], { type: "application/json" });
  const storageId = await uploadBlobToConvex(blob);
  const meta = workspaceMeta(normalized);
  const created = await createWorkspaceAsUser({
    ...meta,
    projectStorageId: storageId as Id<"_storage">,
  });
  activeWorkspace = { id: created.id, revision: created.revision };
  getWebHost()?.onWorkspaceChange?.(created.id);
  return activeWorkspace;
}

/**
 * Upload one or more browser `File` PDFs to Convex Storage, attach them to the
 * active cloud workspace, and cache their bytes in IndexedDB for instant opening.
 */
export async function uploadWebPdfFiles(
  files: readonly File[],
): Promise<{ path: string; name: string; bytes: Uint8Array }[]> {
  const pdfFiles = files.filter((f) => /\.pdf$/i.test(f.name) || f.type === "application/pdf");
  if (pdfFiles.length === 0) return [];

  const ws = await ensureWebWorkspace();
  const uploaded: { path: string; name: string; bytes: Uint8Array }[] = [];

  for (const file of pdfFiles) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const storageId = await uploadBlobToConvex(new Blob([bytes], { type: "application/pdf" }));
    const reg = await registerWorkspacePdfAsUser({
      workspaceId: ws.id,
      storageId,
      fileName: file.name,
      contentType: "application/pdf",
    });
    rememberCloudPdf(storageId, reg.url, file.name);
    await putCachedPdfBytes(storageId, bytes);
    uploaded.push({ path: cloudPdfPath(storageId), name: file.name, bytes });
  }

  return uploaded;
}

/**
 * Upload the job's other documents (memorial, specification, equipment list) the way drawings
 * are: stored with the workspace, cached for this browser, read back by `readCloudPdfBytes`.
 */
export async function uploadWebDocumentFiles(
  files: readonly File[],
): Promise<{ path: string; name: string; contentType?: string }[]> {
  if (files.length === 0) return [];
  const ws = await ensureWebWorkspace();
  const uploaded: { path: string; name: string; contentType?: string }[] = [];
  for (const file of files) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const contentType = file.type || undefined;
    const storageId = await uploadBlobToConvex(
      new Blob([bytes], { type: contentType ?? "application/octet-stream" }),
    );
    const reg = await registerWorkspacePdfAsUser({
      workspaceId: ws.id,
      storageId,
      fileName: file.name,
      ...(contentType ? { contentType } : {}),
    });
    rememberCloudPdf(storageId, reg.url, file.name);
    await putCachedPdfBytes(storageId, bytes);
    uploaded.push({
      path: cloudPdfPath(storageId),
      name: file.name,
      ...(contentType ? { contentType } : {}),
    });
  }
  return uploaded;
}

/** Fetch bytes for a `cloud://<storageId>` drawing, checking IndexedDB cache first. */
export async function readCloudPdfBytes(path: string): Promise<Uint8Array> {
  const storageId = cloudPdfStorageId(path);
  if (!storageId) throw new Error(`Caminho de planta inválido: ${path}`);

  const cached = await getCachedPdfBytes(storageId);
  if (cached) return cached;

  let url = getRememberedCloudPdfUrl(storageId) ?? null;
  if (!url && activeWorkspace) {
    url = await getWorkspaceFileUrlAsUser(activeWorkspace.id, storageId);
    if (url) rememberCloudPdf(storageId, url);
  }
  if (!url) {
    throw new Error("URL da planta na nuvem indisponível. Recarregue o levantamento.");
  }

  let res = await fetch(url);
  // Signed URL may have expired during a long session: refresh once and retry.
  if (!res.ok && activeWorkspace) {
    const refreshed = await getWorkspaceFileUrlAsUser(activeWorkspace.id, storageId);
    if (refreshed) {
      rememberCloudPdf(storageId, refreshed);
      res = await fetch(refreshed);
    }
  }
  if (!res.ok) {
    throw new Error(`Falha ao baixar planta PDF (HTTP ${res.status})`);
  }

  const bytes = new Uint8Array(await res.arrayBuffer());
  await putCachedPdfBytes(storageId, bytes);
  return bytes;
}

/** Open a cloud workspace by Convex ID and hydrate store + signed PDF URLs. */
export async function loadWebWorkspace(
  workspaceId: string,
  openActiveDrawing: (drawingId: string) => Promise<void>,
  clearOpenPdfs: () => void,
): Promise<boolean> {
  const store = useStore.getState();
  store.setStatus("Carregando levantamento da nuvem…");
  try {
    const detail = await getWorkspaceAsUser(workspaceId);
    clearRememberedCloudPdfs();
    for (const file of detail.files) {
      rememberCloudPdf(file.storageId, file.url, file.fileName);
    }

    let saved: Project = emptyProject();
    if (detail.projectUrl) {
      const res = await fetch(detail.projectUrl);
      if (!res.ok) throw new Error(`Falha ao baixar levantamento (HTTP ${res.status})`);
      saved = migrateProject(await res.json());
    }

    // The MCP can edit workspace metadata without rewriting the drawing file.
    const project: Project = {
      ...saved,
      ...overlayWorkspaceIdentity(saved, detail),
    };

    clearOpenPdfs();
    activeWorkspace = { id: detail.id, revision: detail.revision };
    store.resetProject(project, null);

    const firstId = project.activeDrawingId ?? project.drawings[0]?.id;
    if (firstId) {
      await openActiveDrawing(firstId);
    }

    const legacyDesktopPdfs = project.drawings.filter((d) => d.path && !isCloudPdfPath(d.path));
    if (legacyDesktopPdfs.length > 0) {
      useStore
        .getState()
        .setStatus(
          `Levantamento aberto · ${legacyDesktopPdfs.length} planta(s) de arquivo desktop precisam ser anexadas aqui`,
        );
    } else {
      useStore.getState().setStatus(null);
    }
    return true;
  } catch (e) {
    store.setStatus(`Não foi possível abrir o levantamento: ${refusalMessage(e)}`);
    return false;
  }
}

/** Save the current web takeoff to Convex Storage + `takeoffWorkspaces`. */
export function saveWebWorkspace(
  opts: { silent?: boolean; force?: boolean } = {},
): Promise<boolean> {
  if (saveInFlight) return saveInFlight;
  saveInFlight = runSaveWebWorkspace(opts).finally(() => {
    saveInFlight = null;
  });
  return saveInFlight;
}

async function runSaveWebWorkspace(opts: { silent?: boolean; force?: boolean }): Promise<boolean> {
  const store = useStore.getState();
  const base = store.project;
  const normalized = identityForSave(base, "save", false);
  const project = withIdentityOf(useStore.getState().project, normalized);
  if (normalized !== base) {
    store.setIdentity({ id: project.id, sentToApp: project.sentToApp });
  }

  try {
    const blob = new Blob([JSON.stringify(project)], { type: "application/json" });
    const storageId = await uploadBlobToConvex(blob);
    const meta = workspaceMeta(project);

    if (!activeWorkspace) {
      const created = await createWorkspaceAsUser({
        ...meta,
        projectStorageId: storageId as Id<"_storage">,
      });
      activeWorkspace = { id: created.id, revision: created.revision };
      getWebHost()?.onWorkspaceChange?.(created.id);
      useStore.getState().markSaved();
      if (!opts.silent) useStore.getState().setStatus("Salvo na nuvem");
      return true;
    }

    try {
      const saved = await saveWorkspaceAsUser({
        id: activeWorkspace.id,
        projectStorageId: storageId,
        expectedRevision: opts.force ? undefined : activeWorkspace.revision,
        ...meta,
      });
      activeWorkspace = { id: activeWorkspace.id, revision: saved.revision };
      useStore.getState().markSaved();
      if (!opts.silent) useStore.getState().setStatus("Salvo na nuvem");
      return true;
    } catch (e) {
      if (
        !opts.silent &&
        e instanceof ConvexError &&
        typeof e.data === "object" &&
        e.data !== null &&
        (e.data as { code?: unknown }).code === "WORKSPACE_CONFLICT"
      ) {
        const choice = await chooseDialog(
          "Este levantamento foi salvo em outra aba ou por outro usuário depois que você o abriu.\n\n" +
            "Salvar como cópia: cria um novo levantamento na nuvem com as suas alterações.\n" +
            "Sobrescrever: grava a sua versão por cima da atual.",
          { yes: "Salvar como cópia", no: "Sobrescrever", cancel: "Cancelar" },
        );
        if (choice === "yes") {
          const copyProject = identityForSave(project, "conflictCopy", false);
          const copyBlob = new Blob([JSON.stringify(copyProject)], { type: "application/json" });
          const copyStorageId = await uploadBlobToConvex(copyBlob);
          const created = await createWorkspaceAsUser({
            ...workspaceMeta(copyProject),
            name: `${copyProject.name} (cópia)`,
            projectStorageId: copyStorageId as Id<"_storage">,
          });
          activeWorkspace = { id: created.id, revision: created.revision };
          useStore.getState().setIdentity({ id: copyProject.id, sentToApp: copyProject.sentToApp });
          useStore.getState().setProjectMeta({ name: `${copyProject.name} (cópia)` });
          useStore.getState().markSaved();
          getWebHost()?.onWorkspaceChange?.(created.id);
          useStore.getState().setStatus("Cópia salva na nuvem");
          return true;
        }
        if (choice === "no") {
          return runSaveWebWorkspace({ silent: false, force: true });
        }
        return false;
      }
      throw e;
    }
  } catch (e) {
    if (!opts.silent) {
      useStore.getState().setStatus(`Falha ao salvar na nuvem: ${refusalMessage(e)}`);
    }
    return false;
  }
}

/** Download a `.takeoff.json` copy to the user's computer (portable backup / desktop interop). */
export function downloadProjectJson(project: Project): void {
  const safeName = (project.name || "takeoff").replace(/[\\/:*?"<>|]+/g, "-").trim() || "takeoff";
  const fileName = `${safeName}.takeoff.json`;
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(project, null, 2)], { type: "application/json" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
  useStore.getState().setStatus(`Arquivo baixado: ${fileName}`);
}

/** Import a `.takeoff.json` file chosen in the browser into a new cloud workspace. */
export async function importProjectJsonFile(
  file: File,
  clearOpenPdfs: () => void,
): Promise<boolean> {
  const store = useStore.getState();
  try {
    const text = await file.text();
    const parsed = migrateProject(JSON.parse(text));
    const project = identityForSave(parsed, "save", false);
    const blob = new Blob([JSON.stringify(project)], { type: "application/json" });
    const storageId = await uploadBlobToConvex(blob);
    const created = await createWorkspaceAsUser({
      ...workspaceMeta(project),
      projectStorageId: storageId as Id<"_storage">,
    });
    clearOpenPdfs();
    clearRememberedCloudPdfs();
    activeWorkspace = { id: created.id, revision: created.revision };
    store.resetProject(project, null);
    getWebHost()?.onWorkspaceChange?.(created.id);
    const missingPdfs = project.drawings.filter((d) => !isCloudPdfPath(d.path)).length;
    store.setStatus(
      missingPdfs > 0
        ? `Importado "${project.name}". Clique em cada planta (${missingPdfs}) para anexar o PDF na nuvem.`
        : `Importado "${project.name}" para a nuvem.`,
    );
    return true;
  } catch (e) {
    store.setStatus(`Não foi possível importar o takeoff: ${refusalMessage(e)}`);
    return false;
  }
}

/** Open a native browser file picker (`<input type="file">`) and resolve with the chosen files. */
export function pickBrowserFiles(accept: string, multiple: boolean): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.multiple = multiple;
    let settled = false;
    const finish = (files: File[]) => {
      if (settled) return;
      settled = true;
      input.remove();
      resolve(files);
    };
    input.addEventListener("change", () => {
      finish(input.files ? Array.from(input.files) : []);
    });
    input.addEventListener("cancel", () => finish([]));
    // Fallback if user cancels in browsers without the cancel event.
    window.addEventListener(
      "focus",
      () => {
        window.setTimeout(() => {
          if (!settled) finish(input.files ? Array.from(input.files) : []);
        }, 400);
      },
      { once: true },
    );
    input.style.display = "none";
    document.body.appendChild(input);
    input.click();
  });
}
