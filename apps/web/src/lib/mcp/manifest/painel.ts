/**
 * Ferramentas MCP de painéis, documentos, atividade e estimativas.
 */

import { PAGINATION_HINT, nowArg } from "./shared-args";
import type { ToolSpec } from "../manifest";

export const PAINEL_TOOLS: readonly ToolSpec[] = [
  // --------------------------------------------------------------------------
  // Dashboards, documents, activity, estimates
  // --------------------------------------------------------------------------
  {
    name: "get_director_overview",
    function: "dashboard:getDirectorOverview",
    title: "Director dashboard",
    description: "KPIs, per-project progress, critical pending items, recent activity and weekly summary for the whole operation.",
    serverArgs: nowArg,
  },
  {
    name: "get_cash_forecast",
    function: "cashflow:forecast",
    title: "90-day cash forecast",
    description:
      "Expected bank balance per day and week for the next 90 days (BRL cents), from measurements, purchase orders, contractors, payroll totals, taxes and fixed bills. Week status: short (below the minimum even with expected measurements), depends (only closes with them), ok. `review` lists what is owed but left out for lack of a date or confirmation; `gaps` lists missing settings. today is YYYY-MM-DD in Brasília.",
  },
  {
    name: "list_project_documents",
    function: "projectDocuments:listByProject",
    title: "List project documents",
    description: "Documents (PDFs) attached to a project with their field-access settings. Download is only available in the app.",
  },
  {
    name: "attach_project_document_pdf",
    function: "projectDocuments:attachPdf",
    title: "Attach PDF document to project",
    description:
      "Add a PDF document (purchase order, invoice, contract, drawing) to a project without upload URLs or storage ids. Pass exactly one of: contentBase64 (PDF bytes, max 3.5 MiB) or sourceUrl (https URL of the PDF, max 32 MiB, typically the downloadUrl from read_sharepoint_file). With externalSource + externalId (e.g. \"CO\" + \"26.37787\") the call is idempotent: a document already registered for that reference in the project is returned with created=false and nothing is downloaded. Returns documentId and created. Requires documentos.write and a full_access agent token.",
    idempotent: true,
    fieldDescriptions: {
      projectId: "Project id from list_projects or resolve_project.",
      name: "Document title shown in the app, e.g. \"Pedido 26.37787CO\".",
      description: "Optional note about the document.",
      technicianAccess:
        "Who in the field can see it: \"none\" (office only, default), \"all\" (every technician assigned to the project) or \"selected\" (only allowedTechnicianIds).",
      allowedTechnicianIds: "User ids of the technicians allowed to see it; only with technicianAccess \"selected\".",
      contentBase64: "Raw PDF as base64, up to 3.5 MiB. Use sourceUrl for larger files.",
      sourceUrl: "https URL of the PDF. Do not pass localhost or private IPs. Max 32 MiB.",
    },
  },
  {
    name: "list_project_activity",
    function: "technicianActivity:listProjectActivity",
    title: "List field activity",
    description: "Paginated feed of field activity (registrations, maintenances, status changes) in a project, optionally for one technician.",
    fieldDescriptions: { paginationOpts: PAGINATION_HINT },
  },
];
