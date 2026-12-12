/**
 * Ferramentas MCP do Takeoff Web (`takeoffWorkspaces`): projetos de levantamento
 * de plantas PDF em `/takeoff/app`. Não confundir com `list_takeoffs` /
 * `create_takeoff` (listas de materiais de compras, tabela `takeoffs`).
 */

import type { ToolSpec } from "../manifest";

export function stripTakeoffWorkspaceForMcp(data: unknown): unknown {
  if (!data || typeof data !== "object") return data;
  const row = data as Record<string, unknown>;
  const { projectStorageId: _storage, projectUrl: _projectUrl, ...rest } = row;
  const files = Array.isArray(row.files)
    ? row.files.map((file) => {
        if (!file || typeof file !== "object") return file;
        const { storageId: _id, ...fileRest } = file as Record<string, unknown>;
        return fileRest;
      })
    : row.files;
  const id = typeof rest.id === "string" ? rest.id : null;
  return {
    ...rest,
    files,
    ...(id ? { appPath: `/takeoff/app/${id}` } : {}),
  };
}

export const TAKEOFF_WEB_TOOLS: readonly ToolSpec[] = [
  {
    name: "list_takeoff_workspaces",
    function: "takeoffWorkspaces:list",
    title: "List Takeoff Web workspaces",
    description:
      "Takeoff Web projects (PDF drawing workspaces at /takeoff/app), newest first. Not purchasing quantity lists (`list_takeoffs`). Optional `includeArchived`. Requires takeoff.use.",
  },
  {
    name: "get_takeoff_workspace",
    function: "takeoffWorkspaces:get",
    title: "Get Takeoff Web workspace",
    description:
      "One Takeoff Web workspace (metadata, attached PDF drawings with download URLs, appPath). Anyone with a PDF URL can access it until the file is deleted. Treat URLs as confidential. Storage ids and the raw project-file url are omitted. Use list_takeoff_workspaces to get the id. Requires takeoff.use.",
    mapResult: stripTakeoffWorkspaceForMcp,
  },
  {
    name: "create_takeoff_workspace",
    function: "takeoffWorkspaces:create",
    title: "Create Takeoff Web workspace",
    description:
      "Create a Takeoff Web project (PDF drawing workspace at /takeoff/app). Not create_takeoff (purchasing). Optional name, client, site, proposalNumber, estimator (defaults to the connected user), system. Generates externalId when omitted; drawingCount and itemCount default to 0. Returns id and revision. Then attach PDFs with attach_takeoff_workspace_pdf. Requires takeoff.use and a full_access agent token.",
    omitArgs: ["projectStorageId"],
    fieldDescriptions: {
      name: "Project title shown in Takeoff Web. Defaults to \"Sem título\".",
      client: "Client / customer name.",
      site: "Site / building name.",
      proposalNumber: "Proposal number (número da PRC/proposta).",
      estimator: "Estimator name; defaults to the connected user.",
      system: "Main system / discipline (e.g. VRF, dutos).",
      externalId: "Stable project id (same as .takeoff.json id). Generated when omitted.",
      drawingCount: "Usually omit; updated when PDFs are attached.",
      itemCount: "Usually omit; the editor fills this from measured items.",
    },
  },
  {
    name: "update_takeoff_workspace",
    function: "takeoffWorkspaces:update",
    title: "Update Takeoff Web workspace",
    description:
      "Change Takeoff Web workspace metadata (name, client, site, proposalNumber, estimator, system). Only provided fields change. externalId is set at creation and cannot be changed (it is the published budget identity). Requires takeoff.use and a full_access agent token.",
    idempotent: true,
  },
  {
    name: "archive_takeoff_workspace",
    function: "takeoffWorkspaces:archive",
    title: "Archive Takeoff Web workspace",
    description:
      "Archive a Takeoff Web workspace so it leaves the default list. Reversible with restore_takeoff_workspace. Requires takeoff.use and a full_access agent token.",
    destructive: true,
    idempotent: true,
  },
  {
    name: "restore_takeoff_workspace",
    function: "takeoffWorkspaces:restore",
    title: "Restore Takeoff Web workspace",
    description:
      "Bring an archived Takeoff Web workspace back to the active list. Requires takeoff.use and a full_access agent token.",
    idempotent: true,
  },
  {
    name: "attach_takeoff_workspace_pdf",
    function: "takeoffWorkspaces:attachPdf",
    title: "Attach PDF drawing to Takeoff Web workspace",
    description:
      "Attach a PDF drawing to a Takeoff Web workspace without upload URLs or storage ids. Pass exactly one of: contentBase64 (PDF bytes, max 3.5 MiB) or sourceUrl (https URL of the PDF, max 32 MiB — typically the downloadUrl from read_sharepoint_file). Registers the file and adds it as a drawing so it opens in /takeoff/app. Returns fileId, fileName, sizeBytes, url, drawingId and drawingCount. Anyone with the URL can access the PDF until the file is deleted. Treat it as confidential. Requires takeoff.use and a full_access agent token.",
    fieldDescriptions: {
      workspaceId: "Takeoff Web workspace id from create_takeoff_workspace or list_takeoff_workspaces.",
      fileName: "PDF file name, e.g. \"1o-pavimento.pdf\".",
      contentBase64: "Raw PDF as base64, up to 3.5 MiB. Use sourceUrl for larger drawings.",
      sourceUrl:
        "https URL of the PDF (SharePoint downloadUrl, or another HTTPS download link). Do not pass localhost or private IPs. Max 32 MiB. The UI upload path accepts 100 MiB.",
    },
  },
];
