/**
 * Ferramentas MCP das ordens de compra (OCs). O contrato completo está em
 * docs/API.md → "Ordem de compra (OC)".
 */

import { nowArg } from "./shared-args";
import type { ToolSpec } from "../manifest";

const EPOCH_MS = "Unix epoch in milliseconds.";
const AUTHORIZATION =
  "Authorizing needs the compras.autorizar permission (directors by default); without it the call is refused.";

const ORDER_FIELDS = {
  number: 'Purchase order number as AA.NNNNNCO, e.g. "26.37838CO". The year must match issuedAt.',
  projectId: "Project (obra) id. Send this or projectLegacyNumber.",
  projectLegacyNumber: "Obra number used by the office, e.g. 1779. Send this or projectId.",
  supplierNameRaw: "Supplier name as written on the order, when supplierId is unknown.",
  billing: '"direct": the supplier invoices the customer; "rlp": invoices RLP.',
  issuedAt: `Issue date. ${EPOCH_MS}`,
  authorizedAt: `Authorization date. ${AUTHORIZATION} ${EPOCH_MS}`,
  expectedDeliveryAt: `Expected delivery. ${EPOCH_MS}`,
  deliveredAt: `Delivery date. ${EPOCH_MS}`,
  supersedesId: "Purchase order that this one replaces, in the same project.",
};

const UPSERT_AUTHORIZATION =
  "Orders issued before 2027 are a historical import: recording their authorization only needs compras.write and does not mean anyone approved them in the app. From 2027 on, authorizing needs compras.autorizar.";

export const ORDENS_DE_COMPRA_TOOLS: readonly ToolSpec[] = [
  {
    name: "list_purchase_orders",
    function: "purchaseOrders:list",
    title: "List purchase orders",
    description:
      "Purchase orders (ordens de compra, OC), newest first. Filter by project, supplier, status, number or work queue (`view`): awaiting_authorization, deliveries_week, without_invoice, overdue_delivery. `complete: false` means there may be more: narrow the filters.",
    serverArgs: nowArg,
    fieldDescriptions: { limit: "Up to 500; default 100." },
  },
  {
    name: "get_purchase_order",
    function: "purchaseOrders:get",
    title: "Get purchase order",
    description: "One purchase order in full, with its PDF link and the same number in other projects.",
  },
  {
    name: "get_purchase_orders_overview",
    function: "purchaseOrders:overview",
    title: "Purchase order queues",
    description: "How many purchase orders wait for authorization, arrive this week, are late or lack an invoice.",
    serverArgs: nowArg,
  },
  {
    name: "get_project_purchase_summary",
    function: "purchaseOrders:projectSummary",
    title: "Project purchases vs. budget",
    description:
      "Material budget from the contract, total purchased (by billing and status) and what is left for a project. Use to see whether an obra is over budget on material.",
  },
  {
    name: "get_purchase_order_reconciliation",
    function: "purchaseOrders:reconciliation",
    title: "Purchase order weekly check",
    description:
      "Orders stuck waiting for authorization, late deliveries, delivered without invoice, issued without PDF, and numbers used in more than one project.",
    serverArgs: nowArg,
  },
  {
    name: "list_purchase_order_projects",
    function: "purchaseOrders:projectOptions",
    title: "List projects for purchase orders",
    description: "Open projects (id, number, name, customer) to choose from when creating a purchase order.",
  },
  {
    name: "create_purchase_order",
    function: "purchaseOrders:create",
    title: "Create purchase order",
    description: `Issue a purchase order. Omit number to get the next one. Without status it starts at awaiting_authorization. ${AUTHORIZATION} Returns id, number and warnings to show the user.`,
    fieldDescriptions: ORDER_FIELDS,
  },
  {
    name: "upsert_purchase_order",
    function: "purchaseOrders:upsert",
    title: "Create or update purchase order by number",
    description: `Load a purchase order that already has a number (e.g. from an e-mail or spreadsheet). The key is number + project, so repeating the call does not duplicate it. Omitted fields stay as they are. A status earlier than the current one is ignored and reported in warnings: show them to the user, and read the order to confirm the status that was kept. ${UPSERT_AUTHORIZATION}`,
    idempotent: true,
    fieldDescriptions: {
      ...ORDER_FIELDS,
      authorizedAt: `Authorization date. ${UPSERT_AUTHORIZATION} ${EPOCH_MS}`,
    },
  },
  {
    name: "update_purchase_order",
    function: "purchaseOrders:update",
    title: "Update purchase order",
    description: `Change a purchase order. Omitted fields stay as they are; null clears an optional one. ${AUTHORIZATION}`,
    idempotent: true,
    fieldDescriptions: ORDER_FIELDS,
  },
  {
    name: "set_purchase_order_status",
    function: "purchaseOrders:setStatus",
    title: "Set purchase order status",
    description: `Move a purchase order: draft → awaiting_authorization → authorized → delivered → invoiced, or cancelled before invoicing. ${AUTHORIZATION} Confirm with the user before authorizing or cancelling.`,
    destructive: true,
    fieldDescriptions: {
      at: `Date of the event; defaults to now. ${EPOCH_MS}`,
      by: "Who authorized or received it; defaults to the connected user.",
      invoiceNumber: "Required when moving to invoiced, unless the order already has it.",
    },
  },
  {
    name: "delete_purchase_order_draft",
    function: "purchaseOrders:remove",
    title: "Delete draft purchase order",
    description: "Delete a purchase order still in draft. Issued orders are cancelled with set_purchase_order_status.",
  },
];
