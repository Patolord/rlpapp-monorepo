/**
 * Ferramentas MCP da manutenção: ordens de serviço (OS), formulários da visita
 * e planos de PMOC. O atendimento em campo (check-in, fotos, assinatura) é do
 * app do técnico e fica de fora.
 */

import type { ToolSpec } from "../manifest";

const EPOCH_MS = "Unix epoch in milliseconds.";
const COMPETENCE = 'Month as YYYY-MM, e.g. "2027-01".';

const PLAN_FIELDS = {
  startCompetence: `First month of the plan. ${COMPETENCE}`,
  endCompetence: `Last month of the plan. ${COMPETENCE}`,
  visitDay: "Day of the month of each visit, 1-28.",
  technicianId: "Technician of the visits (list_service_order_technicians).",
  responsibleName: "Engineer or technician legally responsible for the PMOC.",
  responsibleRegistry: "CREA/CFT registration of the responsible person.",
  responsibleArt: "ART/TRT number.",
  activities: "Checklist of the plan: id (any unique string), label and frequency of each activity.",
};

/** Tira ids de storage e o traço das assinaturas; as fotos ficam pela URL. */
export function stripServiceOrderForMcp(data: unknown): unknown {
  if (Array.isArray(data)) return data.map(stripServiceOrderForMcp);
  if (!data || typeof data !== "object") return data;
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(data)) {
    if (key === "photoIds") {
      result.photoCount = Array.isArray(value) ? value.length : 0;
    } else if (key === "photos" && Array.isArray(value)) {
      result.photos = value.map((photo: { url?: unknown }) => photo.url);
    } else if (key === "technicianSignature" || key === "customerSignature") {
      const signature = value as { name?: string } | null;
      result[key] = signature ? { signed: true, name: signature.name ?? null } : null;
    } else {
      result[key] = stripServiceOrderForMcp(value);
    }
  }
  return result;
}

export const MANUTENCAO_TOOLS: readonly ToolSpec[] = [
  {
    name: "list_service_orders",
    function: "serviceOrders:list",
    title: "List service orders",
    description:
      "Maintenance visits (ordens de serviço, OS) with a date in the period [from, to), newest first: customer, technician, type, status, check-in/out and outcome. Filter by technician, customer, type or status. `truncated: true` means the period has more visits than one call reads: use a shorter period.",
    omitArgs: ["packed"],
    fieldDescriptions: {
      from: `Start of the period, included. ${EPOCH_MS}`,
      to: `End of the period, not included. ${EPOCH_MS}`,
    },
  },
  {
    name: "list_pending_service_orders",
    function: "serviceOrders:listPending",
    title: "List service orders with open issues",
    description:
      "Finished visits that left something to solve (pendingNote) and that the office has not resolved yet, oldest first.",
    omitArgs: ["packed"],
  },
  {
    name: "get_service_order",
    function: "serviceOrders:get",
    title: "Get service order",
    description:
      "One visit in full: form answers, report, PMOC equipment checks, photo URLs and who signed. Photo URLs are confidential customer data.",
    mapResult: stripServiceOrderForMcp,
  },
  {
    name: "list_service_order_technicians",
    function: "serviceOrders:technicians",
    title: "List maintenance technicians",
    description: "Users who can be assigned to a service order. Use to resolve technicianId.",
  },
  {
    name: "create_service_order",
    function: "serviceOrders:create",
    title: "Create service order",
    description:
      "Schedule a maintenance visit for a customer. The assigned technician is notified. PMOC visits are not created here: they come from the PMOC plan. Check list_service_orders for the same customer and period first to avoid duplicates. Returns the service order id.",
    fieldDescriptions: {
      address: "Visit address. Defaults to the customer's address.",
      scheduledFor: `Visit date and time. ${EPOCH_MS}`,
      formId: "Form the technician fills in (list_service_order_forms). Omit unless the user asks for a specific one.",
    },
  },
  {
    name: "update_service_order",
    function: "serviceOrders:updateScheduled",
    title: "Reschedule or reassign service order",
    description:
      "Change date, technician, address or description of a visit that has not started. Replaces all four: read the order first and send the current address and description too, or they are cleared.",
    idempotent: true,
    fieldDescriptions: {
      scheduledFor: `Visit date and time. ${EPOCH_MS}`,
      technicianId: "Technician id, or null to leave the visit unassigned.",
    },
  },
  {
    name: "cancel_service_order",
    function: "serviceOrders:cancel",
    title: "Cancel service order",
    description: "Cancel a visit, with the reason. Cannot be undone; confirm with the user first.",
    destructive: true,
  },
  {
    name: "resolve_service_order_issue",
    function: "serviceOrders:resolvePendingNote",
    title: "Resolve open issue of a service order",
    description: "Mark the open issue of a finished visit as solved, removing it from list_pending_service_orders.",
  },
  {
    name: "link_service_order_customer",
    function: "serviceOrders:linkToCustomer",
    title: "Link service order to customer",
    description: "Link to a registered customer a visit opened in the field with a typed customer name (customerId null).",
  },
  {
    name: "list_service_order_messages",
    function: "serviceOrders:messages",
    title: "List service order messages",
    description: "Conversation between the office and the technician in a service order, oldest first.",
  },
  {
    name: "post_service_order_message",
    function: "serviceOrders:postMessage",
    title: "Send message in service order",
    description:
      "Write to the technician in the service order's internal conversation, signed by the connected user. The customer does not see it.",
  },
  {
    name: "list_service_order_forms",
    function: "serviceOrderForms:list",
    title: "List visit forms",
    description: "Active forms technicians fill in during visits, with their questions and the visit types that use each by default.",
  },
  {
    name: "list_maintenance_plans",
    function: "maintenancePlans:list",
    title: "List PMOC plans",
    description: "PMOC maintenance plans by customer, with period and visit day. Use to find plans about to expire.",
  },
  {
    name: "get_maintenance_plan",
    function: "maintenancePlans:get",
    title: "Get PMOC plan",
    description: "One PMOC plan with activities, equipment and visits.",
  },
  {
    name: "get_maintenance_plan_report",
    function: "maintenancePlans:report",
    title: "Get PMOC report",
    description: "Finished visits of a PMOC plan and what was checked in each piece of equipment, for up to 12 months.",
    fieldDescriptions: {
      from: `First month. ${COMPETENCE}`,
      to: `Last month. ${COMPETENCE}`,
    },
  },
  {
    name: "create_maintenance_plan",
    function: "maintenancePlans:create",
    title: "Create PMOC plan",
    description:
      "Create a PMOC plan for a customer. The app schedules its monthly visits by itself. Add the equipment next with save_maintenance_plan_equipment. Returns the plan id.",
    fieldDescriptions: PLAN_FIELDS,
  },
  {
    name: "update_maintenance_plan",
    function: "maintenancePlans:update",
    title: "Update PMOC plan",
    description:
      "Change a PMOC plan, for example to renew it with a later endCompetence. Replaces every field: read it with get_maintenance_plan and send the unchanged ones too.",
    idempotent: true,
    fieldDescriptions: PLAN_FIELDS,
  },
  {
    name: "close_maintenance_plan",
    function: "maintenancePlans:close",
    title: "Close PMOC plan",
    description: "End a PMOC plan and cancel its visits that have not started. Confirm with the user first.",
    destructive: true,
  },
  {
    name: "save_maintenance_plan_equipment",
    function: "maintenancePlans:saveEquipmentItem",
    title: "Save PMOC plan equipment",
    description: "Add equipment to a PMOC plan, or change it when equipmentId is given. Replaces every field: when changing, send environment and capacity too. `active: false` takes it out of the next visits.",
  },
];
