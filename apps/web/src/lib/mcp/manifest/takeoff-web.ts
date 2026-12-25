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
  {
    name: "submit_takeoff_quantities",
    function: "takeoffWorkspaces:submitQuantities",
    title: "Submit takeoff quantities",
    description:
      "Send what you read on the attached drawings: page scales, rooms, budget lines with their marks, and questions for the estimator. Send WHERE things are, never a length: the app measures from the page scale. Never send a price: a line takes the company catalog's price, and a line the catalog does not have stays unpriced and is reported. Coordinates are PDF points ([x, y], 72 per inch) from the TOP-LEFT corner of the page as displayed; pages count from 1. Everything lands as suggestions a person reviews in /takeoff/app. All or nothing: if anything is wrong nothing is saved and the error lists every problem. Safe to repeat: a mark of the same line in the same place is skipped, not doubled. To correct earlier marks, resend the line with replacePending: true. Send big takeoffs in several calls, one after the other (one tab or floor each). Someone with the workspace open in the editor must reload to see the result. Rectangular duct networks and VRF systems are priced by run in the editor and cannot be sent here. Returns each line with quantity, unit price, total and, when off catalog, similar materials; the totals; and openDecisions. Requires takeoff.use and a full_access agent token.",
    fieldDescriptions: {
      workspaceId: "Takeoff Web workspace id.",
      scales:
        "Scale of each page used: drawing (id or file name), page, and either ratio (50 for 1:50) or calibrate ({a, b, meters}: the two ends of a written dimension, the reliable way). A length on a page with no scale counts as zero and is reported.",
      rooms:
        "Optional outlines (at least 3 points) of rooms on a page. Marks inside an outline belong to that room when they do not name one.",
      lines:
        "Budget lines. materialId (from search_material_catalog) or name (exact catalog name or SKU; or a descriptive name in Portuguese plus unit when the catalog has none). discipline = budget tab, e.g. \"Exaustão\", \"Infra AC\", \"AC Áreas Comuns\"; one per system. group = section, e.g. \"Tubulações\". marks: drawing, page, points, room (room or floor name, the section in the Excel), repeat (identical floors drawn once), verticalMeters (rise or drop of a run in metres), label. For a line counted in pieces every point is one piece; for one in metres points is one run; for one in m² one outline. quantity: only for what has no place on the drawing (a total from a table); it replaces the quantity sent before and is reported as unmarked.",
      questions:
        "What the drawings do not settle, in Portuguese: text, assumption (what you used meanwhile) and line (name of the budget line). The answers come back in get_takeoff_budget.",
      replacePending:
        "true: first take back the unreviewed marks of the lines in this call. A line of yours sent with no marks is then removed. Marks a person already reviewed are never touched.",
    },
  },
  {
    name: "get_takeoff_budget",
    function: "takeoffWorkspaces:getBudget",
    title: "Get takeoff budget",
    description:
      "The budget of a Takeoff Web workspace as the Excel prints it: tabs, sections (rooms or item groups), lines with quantity, unit prices (R$) and totals; the scale of each page; openDecisions (unpriced lines, old prices, pages without scale, marks without room, questions, suggestions waiting for review) and the estimator's answers to earlier questions. Use disciplines or totalsOnly on big takeoffs. Requires takeoff.use.",
    readOnly: true,
    fieldDescriptions: {
      disciplines: "Only these tabs, by name. Omit for all.",
      sectionsBy: "\"local\" (rooms) or \"grupo\" (item groups). Defaults to the workspace's setting.",
      totalsOnly: "true: section totals without their lines.",
    },
  },
  {
    name: "export_takeoff_xlsx",
    function: "takeoffWorkspaces:exportXlsx",
    title: "Export takeoff to Excel",
    description:
      "Generate the RLP \"Planilha Orçamentária\" workbook (.xlsx, same layout and formulas as the editor's export) and return a download url valid for one hour, with fileName, totals and openDecisions. Tell the person about the openDecisions with the file: unreviewed suggestions and unpriced lines are in it as they stand. Anyone with the url can download it; treat it as confidential. Requires takeoff.use.",
    readOnly: true,
    fieldDescriptions: {
      disciplines: "Only these tabs, by name. Omit for all.",
      sectionsBy: "\"local\" (rooms) or \"grupo\" (item groups). Defaults to the workspace's setting.",
      prices: "false leaves the prices blank: a quantity list for a supplier quote.",
    },
  },
];
